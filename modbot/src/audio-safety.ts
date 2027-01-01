export interface AudioLevel {
  peakDbfs: number;
  rmsDbfs: number;
}

const DEFAULT_PEAK_THRESHOLD_DBFS = -1;
const MIN_RMS_THRESHOLD_DBFS = -12;
const REQUIRED_LOUD_BLOCKS = 3;

export function voicePeakThresholdDbfs(): number {
  const configured = process.env.VOICE_PEAK_THRESHOLD_DBFS;
  if (configured === undefined || configured.trim() === '') return DEFAULT_PEAK_THRESHOLD_DBFS;
  const value = Number(configured);
  if (!Number.isFinite(value) || value < -60 || value > 0) {
    throw new Error('VOICE_PEAK_THRESHOLD_DBFS must be between -60 and 0 dBFS.');
  }
  return value;
}

export class VoicePeakGuard {
  private loudBlocks = 0;
  private warned = false;

  constructor(private readonly peakThresholdDbfs = voicePeakThresholdDbfs()) {
    if (!Number.isFinite(peakThresholdDbfs) || peakThresholdDbfs < -60 || peakThresholdDbfs > 0) {
      throw new Error('Peak threshold must be between -60 and 0 dBFS.');
    }
  }

  inspect(pcm: Buffer): AudioLevel | undefined {
    if (pcm.length % 2 !== 0) throw new Error('PCM audio must contain complete 16-bit samples.');
    if (!pcm.length) {
      this.loudBlocks = 0;
      return undefined;
    }

    let peak = 0;
    let sumSquares = 0;
    const samples = pcm.length / 2;
    for (let offset = 0; offset < pcm.length; offset += 2) {
      const sample = pcm.readInt16LE(offset) / 32768;
      const magnitude = Math.abs(sample);
      peak = Math.max(peak, magnitude);
      sumSquares += sample * sample;
    }

    const peakDbfs = peak === 0 ? Number.NEGATIVE_INFINITY : 20 * Math.log10(peak);
    const rms = Math.sqrt(sumSquares / samples);
    const rmsDbfs = rms === 0 ? Number.NEGATIVE_INFINITY : 20 * Math.log10(rms);
    if (peakDbfs < this.peakThresholdDbfs || rmsDbfs < MIN_RMS_THRESHOLD_DBFS) {
      this.loudBlocks = 0;
      return undefined;
    }

    this.loudBlocks++;
    if (this.warned || this.loudBlocks < REQUIRED_LOUD_BLOCKS) return undefined;
    this.warned = true;
    return { peakDbfs, rmsDbfs };
  }
}
