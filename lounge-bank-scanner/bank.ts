import type { Bank, BankMessage, ConversationSlice, ScanConfig } from "./types";

const MAX_BANK_SIZE = 500;

export class BankStore {
  private banks = new Map<string, Bank>(); // key: `${guildId}:${channelId}`

  private key(guildId: string, channelId: string) {
    return `${guildId}:${channelId}`;
  }

  /** Load all lounges across a guild as banks — call once per guild on scan start. */
  ensureBank(guildId: string, channelId: string): Bank {
    const k = this.key(guildId, channelId);
    let bank = this.banks.get(k);
    if (!bank) {
      bank = { channelId, guildId, messages: [] };
      this.banks.set(k, bank);
    }
    return bank;
  }

  push(msg: BankMessage): void {
    const bank = this.ensureBank(msg.guildId, msg.channelId);
    bank.messages.push(msg);
    if (bank.messages.length > MAX_BANK_SIZE) {
      bank.messages.splice(0, bank.messages.length - MAX_BANK_SIZE);
    }
  }

  allBanks(): Bank[] {
    return [...this.banks.values()];
  }

  banksForGuild(guildId: string): Bank[] {
    return this.allBanks().filter((b) => b.guildId === guildId);
  }

  /** Slice each bank into scannable windows within config.windowMs. */
  slicesFor(bank: Bank, config: ScanConfig): ConversationSlice[] {
    if (bank.messages.length < config.minMessages) return [];
    const slices: ConversationSlice[] = [];
    let start = 0;
    for (let end = 0; end < bank.messages.length; end++) {
      while (bank.messages[end].createdAt - bank.messages[start].createdAt > config.windowMs) {
        start++;
      }
      const windowMsgs = bank.messages.slice(start, end + 1);
      if (windowMsgs.length >= config.minMessages) {
        slices.push({ bank, messages: windowMsgs });
      }
    }
    return slices;
  }
}
