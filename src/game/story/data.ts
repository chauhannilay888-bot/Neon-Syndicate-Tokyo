// NEON SYNDICATE: THE FALL OF TOKYO — Story Data
// Structured campaign data, dialogue, character bios, mission outlines.

export interface DialogueLine {
  speaker: string;
  text: string;
  color?: string;
  dur?: number;
  voiceId?: string; // for future voice asset loading
}

export interface StoryCharacter {
  id: string;
  name: string;
  age: number;
  role: string;
  bio: string;
  voiceNote: string;
}

export const STORY_CHARACTERS: Record<string, StoryCharacter> = {
  ren: { id: "ren", name: "Ren Takahashi", age: 27, role: "The Outsider", bio: "Intelligent, calm, observant. Son of detective Kenji Takahashi, publicly accused of corruption and reported dead. Receives a message claiming his father was innocent.", voiceNote: "Young adult male, calm, grounded, slightly deep." },
  goro: { id: "goro", name: "Goro Mizuno", age: 34, role: "The Enforcer", bio: "Aggressive, disciplined, loyal. Younger sister Emi disappeared after he witnessed a secret meeting. Became a Syndicate operative under Madame Kuroi.", voiceNote: "Mature male, deep, firm, powerful, occasionally strained." },
  mika: { id: "mika", name: "Mika Kurosawa", age: 29, role: "The Ghost", bio: "Intelligent, analytical, sarcastic, emotionally guarded. Cybersecurity specialist whose father Hiroshi disappeared after she found suspicious transactions. Possesses a fragment of Project Zero.", voiceNote: "Adult female, clear, confident, intelligent, dry delivery." },
  kuroi: { id: "kuroi", name: "Madame Kuroi", age: 48, role: "Syndicate Leader", bio: "Elegant, calculating leader of the Syndicate. Recruits the three protagonists. Knew Kenji Takahashi. Complicated history with the Black Veil. Morally ambiguous.", voiceNote: "Mature female, elegant, composed, authoritative." },
  sato: { id: "sato", name: "Akira Sato", age: 61, role: "Main Antagonist", bio: "Respected businessman and philanthropist who secretly controls the Black Veil. Prefers manipulation over direct confrontation.", voiceNote: "Mature male, smooth, controlled, intimidating." },
  kenji: { id: "kenji", name: "Kenji Takahashi", age: 0, role: "Ren's Father", bio: "Former detective who investigated the Black Veil. Officially dead after the Night of Silence, but evidence suggests otherwise." },
  emi: { id: "emi", name: "Emi Mizuno", age: 0, role: "Goro's Sister", bio: "Disappeared after investigating the Black Veil. Connected to Project Zero." },
  hiroshi: { id: "hiroshi", name: "Hiroshi Kurosawa", age: 0, role: "Mika's Father", bio: "Technology executive who helped develop Project Zero and later became involved with Akira Sato." },
  daichi: { id: "daichi", name: "Daichi Moriyama", age: 0, role: "Crimson Koi Leader", bio: "Leader of the Crimson Koi gang, manipulated by the Black Veil." },
};

export const PROLOGUE_DIALOGUE: DialogueLine[] = [
  { speaker: "Unknown", text: "You don't know me.", color: "#aaa", dur: 3.5 },
  { speaker: "Unknown", text: "But I knew your father.", color: "#aaa", dur: 3.5 },
  { speaker: "Unknown", text: "He didn't die because he was corrupt.", color: "#aaa", dur: 4 },
  { speaker: "Unknown", text: "He died because he discovered something he wasn't supposed to see.", color: "#aaa", dur: 5 },
  { speaker: "Unknown", text: "If you want the truth, go to Shinjuku. Ask for Madame Kuroi.", color: "#ff8a1f", dur: 5 },
  { speaker: "Unknown", text: "ONE MORE THING. DON'T TRUST ANYONE.", color: "#ff4040", dur: 4.5 },
];

export interface StoryMission {
  id: string;
  name: string;
  act: number;
  char: string;
  desc: string;
  intro: string;
  objective: string;
  requires: string[];
  reward: number;
  locationHint: string;
}

export const STORY_MISSIONS: StoryMission[] = [
  // Prologue / Act 0
  { id: "neon_welcome", name: "Neon Welcome", act: 0, char: "ren", desc: "Travel to Shinjuku and meet Madame Kuroi. Recover a stolen vehicle connected to the Crimson Koi.", intro: "The message was clear. Find Madame Kuroi in Shinjuku.", objective: "Meet Madame Kuroi at Shinjuku", requires: [], reward: 2500, locationHint: "shinjuku" },
  // Act I
  { id: "fathers_shadow", name: "Father's Shadow", act: 1, char: "ren", desc: "Investigate locations connected to Kenji Takahashi's last cases.", intro: "Your father's case files were incomplete. Something is missing.", objective: "Investigate the old precinct records", requires: ["neon_welcome"], reward: 3000, locationHint: "marunouchi" },
  { id: "sisters_echo", name: "Sister's Echo", act: 1, char: "goro", desc: "Follow a lead on Emi while working a Syndicate job.", intro: "Madame Kuroi has a job. And maybe a clue about Emi.", objective: "Complete the enforcement job and search the site", requires: ["neon_welcome"], reward: 3500, locationHint: "roppongi" },
  { id: "ghost_protocol", name: "Ghost Protocol", act: 1, char: "mika", desc: "Trace suspicious transactions linked to Akira Sato.", intro: "The ledger doesn't lie. Sato's name keeps appearing.", objective: "Access the corporate server remotely", requires: ["neon_welcome"], reward: 3200, locationHint: "ginza" },
  { id: "convergence", name: "Convergence", act: 1, char: "ren", desc: "All three meet at an abandoned Tokyo Port warehouse.", intro: "The leads point to the same place. Tokyo Port.", objective: "Reach the abandoned warehouse", requires: ["fathers_shadow", "sisters_echo", "ghost_protocol"], reward: 5000, locationHint: "port" },
  // Act II
  { id: "false_king", name: "The False King", act: 2, char: "goro", desc: "Confront the Crimson Koi and Daichi Moriyama.", intro: "The Crimson Koi are moving. Daichi thinks he's in control.", objective: "Infiltrate Crimson Koi territory", requires: ["convergence"], reward: 4500, locationHint: "shibuya" },
  { id: "eclipse_signal", name: "Eclipse Signal", act: 2, char: "mika", desc: "Intercept communications about Operation Eclipse.", intro: "They're calling it Operation Eclipse. We need to know what it is.", objective: "Locate the signal source", requires: ["false_king"], reward: 4000, locationHint: "odaiba" },
  { id: "kuroi_vanishes", name: "Kuroi Vanishes", act: 2, char: "ren", desc: "Madame Kuroi disappears. The Syndicate falls into chaos.", intro: "She's gone. And now everyone is looking for us.", objective: "Survive the Syndicate purge and escape", requires: ["eclipse_signal"], reward: 5500, locationHint: "shinjuku" },
  // Act III
  { id: "city_of_lies", name: "City of Lies", act: 3, char: "ren", desc: "Find evidence that contradicts Kenji's official death.", intro: "The death certificate doesn't match the timeline.", objective: "Recover the Night of Silence files", requires: ["kuroi_vanishes"], reward: 4800, locationHint: "palace" },
  { id: "emi_choice", name: "Emi's Choice", act: 3, char: "goro", desc: "Discover whether Emi entered the Black Veil voluntarily.", intro: "The messages from Emi... they don't sound forced.", objective: "Find Emi's last known location", requires: ["city_of_lies"], reward: 5000, locationHint: "sumida" },
  { id: "zero_fragment", name: "Zero Fragment", act: 3, char: "mika", desc: "Learn that Hiroshi's credentials recently accessed Project Zero.", intro: "Dad's credentials were used yesterday. He's alive.", objective: "Trace the Project Zero access", requires: ["emi_choice"], reward: 5200, locationHint: "shiodome" },
  // Act IV
  { id: "the_betrayal", name: "The Betrayal", act: 4, char: "ren", desc: "Madame Kuroi returns. Confront her about Kenji.", intro: "She knew. All this time, she knew he was alive.", objective: "Confront Madame Kuroi", requires: ["zero_fragment"], reward: 6000, locationHint: "roppongi" },
  { id: "satos_offer", name: "Sato's Offer", act: 4, char: "mika", desc: "Akira Sato offers a deal. Question each other's loyalty.", intro: "Sato wants to talk. That is never a good sign.", objective: "Meet Sato and decide", requires: ["the_betrayal"], reward: 6500, locationHint: "marunouchi" },
  // Act V
  { id: "last_light", name: "The Last Light of Tokyo", act: 5, char: "ren", desc: "Final convergence. Find family. Stop Operation Eclipse.", intro: "Sato is activating Eclipse. This ends tonight.", objective: "Stop Operation Eclipse and confront Sato", requires: ["satos_offer"], reward: 10000, locationHint: "odaiba" },
];

export type EndingId = "dawn" | "new_king" | "last_betrayal";

export const ENDINGS: Record<EndingId, { title: string; desc: string }> = {
  dawn: { title: "The Dawn", desc: "The Black Veil is exposed and the organisation collapses." },
  new_king: { title: "The New King", desc: "The protagonists take control of the criminal network instead of destroying it." },
  last_betrayal: { title: "The Last Betrayal", desc: "Mika preserves Project Zero rather than releasing it. The protagonists separate." },
};

export const RANDOM_EVENTS = [
  { id: "unknown_caller", name: "Unknown Caller", desc: "An anonymous call mentions something from your past.", minAct: 1, cooldown: 300 },
  { id: "black_sedan", name: "The Black Sedan", desc: "A suspicious black sedan follows briefly then disappears.", minAct: 1, cooldown: 240 },
  { id: "strange_newspaper", name: "Strange Newspaper", desc: "A newspaper references a previous mission with a new clue.", minAct: 2, cooldown: 400 },
  { id: "unexpected_witness", name: "Unexpected Witness", desc: "A civilian recognises you and tries to communicate.", minAct: 1, cooldown: 360 },
  { id: "abandoned_phone", name: "Abandoned Phone", desc: "A phone with an audio recording connected to one of the families.", minAct: 2, cooldown: 420 },
  { id: "unexpected_encounter", name: "Unexpected Encounter", desc: "A supporting character appears unexpectedly.", minAct: 2, cooldown: 500 },
];
