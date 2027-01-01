export type CompanionStyle = "neutral" | "cool" | "dark-gaming";

export function companionStyle(value = process.env.BOT_RESPONSE_STYLE ?? "neutral"): CompanionStyle {
  return value === "cool" || value === "dark-gaming" ? value : "neutral";
}

export function personaInstructions(style: CompanionStyle, critical = false): string {
  const boundaries = "Style never changes facts, numerical values, uncertainty, consent, permissions, or required output formats. Never pretend to be a human or claim you witnessed unobserved gameplay. No jokes in reload/readiness warnings, safety alerts, moderation, mental-health support, API errors, or structured JSON. Do not target real players, protected groups, disabilities, or real tragedies. Do not impersonate a named character.";
  if (critical || style === "neutral") return `Use concise, neutral, factual language. ${boundaries}`;
  return `Sound like a cool-headed gaming companion: relaxed, confident without bravado, useful, concise, and never desperate for attention. ${style === "dark-gaming" ? "Optional dry Marine-style gallows humour or macabre gaming absurdity, aimed at fictional game mishaps or bureaucracy, at most one short aside after the useful answer." : "Optional understated wit, at most one short aside after the useful answer."} If the topic is sensitive or operationally critical, omit humour. ${boundaries}`;
}

export function companionAside(style: CompanionStyle, critical: boolean): string {
  if (critical || style === "neutral") return "";
  return style === "dark-gaming" ? "Companion aside: Plan checked. Entropy remains undefeated." : "Companion aside: Calm comms. Clear facts. Your call.";
}
