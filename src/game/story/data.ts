// Story data: who speaks, and what the archive reveals. Spoken lines live in lines.json (tools/voice/script.py).
import lines from "./lines.json";

export const LINES = lines as unknown as Record<string, [string, string]>;

export interface Speaker { name: string; color: string; model: string | null }
export const SPEAKERS: Record<string, Speaker> = {
  ren: { name: "Ren", color: "#ff8a1f", model: "Male_Adult_10" },
  goro: { name: "Goro", color: "#2d8cff", model: "Male_Adult_04" },
  mika: { name: "Mika", color: "#c84bff", model: "Female_Adult_12" },
  kuroi: { name: "Madame Kuroi", color: "#e8c64a", model: "Business_Female_01" },
  sato: { name: "Akira Sato", color: "#ff5a5a", model: "Business_Male_06" },
  kenji: { name: "Kenji Takahashi", color: "#7fd8c0", model: "Business_Male_03" },
  emi: { name: "Emi Mizuno", color: "#ff9ac0", model: "Female_Adult_02" },
  hiroshi: { name: "Hiroshi Kurosawa", color: "#9ab4ff", model: "Business_Male_01" },
  daichi: { name: "Daichi Moriyama", color: "#ff4040", model: "Male_Adult_18" },
  thug: { name: "Koi Soldier", color: "#d07070", model: "Male_Adult_07" },
  civilian: { name: "Witness", color: "#cccccc", model: "Female_Adult_07" },
  tv: { name: "News", color: "#9fd8ff", model: null },
  unknown: { name: "Unknown Number", color: "#b0ffb0", model: null },
};

export const ACTS = ["Prologue", "Act I · Three Strangers", "Act II · The False King", "Act III · The City of Lies", "Act IV · The Betrayal", "Act V · The Last Light of Tokyo"];

export type ArchiveKind = "People" | "Evidence" | "Recordings" | "Events" | "Relationships";
export interface Entry { kind: ArchiveKind; title: string; text: string; lines?: string[] }
/** Nothing here is visible until the story or an event unlocks its key. */
export const ARCHIVE: Record<string, Entry> = {
  ren: { kind: "People", title: "Ren Takahashi, 27 · The Outsider", text: "Calm, watchful, works alone. Grew up as the son of a detective the papers called corrupt." },
  kenji: { kind: "People", title: "Kenji Takahashi", text: "Detective. Publicly accused of taking bribes. Reported dead seven years ago." },
  kuroi: { kind: "People", title: "Madame Kuroi, 48", text: "Runs the Syndicate. Courteous, precise, and careful with what she admits to knowing." },
  goro: { kind: "People", title: "Goro Mizuno, 34 · The Enforcer", text: "Disciplined and loyal. Serves Kuroi because she promised to help find his sister." },
  emi: { kind: "People", title: "Emi Mizuno", text: "Goro's sister. Missing since the night he saw a meeting he should not have." },
  mika: { kind: "People", title: "Mika Kurosawa, 29 · The Ghost", text: "Cybersecurity specialist. Dry, guarded, trusts logs more than people." },
  hiroshi: { kind: "People", title: "Hiroshi Kurosawa", text: "Technology executive and Mika's father. Disappeared after she found his company's ghost account." },
  sato: { kind: "People", title: "Akira Sato, 61", text: "Businessman and philanthropist. His signature is on an account that should not exist." },
  daichi: { kind: "People", title: "Daichi Moriyama", text: "Leader of the Crimson Koi. Sells muscle to whoever pays; lately, Black Veil." },
  ev_message: { kind: "Recordings", title: "The message", text: "Unknown number, the night of the body in the bay.", lines: ["p_msg1", "p_msg2", "p_msg3", "p_msg4"] },
  ev_call: { kind: "Events", title: "A call Ren was not meant to hear", text: "After the first job, Kuroi told someone that Kenji's son had arrived." },
  ev_zero: { kind: "Evidence", title: "The Zero meeting", text: "A Koi soldier places Emi at a Project Zero meeting, taking pictures. He says she went willingly." },
  ev_ledger: { kind: "Evidence", title: "Ghost charity ledger", text: "Payments from Hiroshi Kurosawa's company, countersigned by Akira Sato. Mentions port warehouse seven." },
  ev_photo: { kind: "Evidence", title: "Torn surveillance photo", text: "Three men at the port, seven years ago. One of them walks like a policeman." },
  ev_veil: { kind: "Evidence", title: "Black Veil", text: "Not a gang: the people who decide which gangs exist. Corporations, officials, syndicates." },
  ev_eclipse: { kind: "Evidence", title: "Operation Eclipse", text: "A single switch that rewrites bank records, police files and the news overnight." },
  ev_koi: { kind: "Evidence", title: "Koi payment slip", text: "Daichi is paid through the same ghost charity." },
  ev_bracelet: { kind: "Evidence", title: "Hospital bracelet", text: "Kenji Takahashi, admitted two days after his own funeral." },
  ev_casenote: { kind: "Recordings", title: "Kenji's case note", text: "Left in an evidence locker.", lines: ["b_ke"] },
  ev_emi: { kind: "Recordings", title: "Emi's recording", text: "Found in the room where she hid.", lines: ["n_emi"] },
  ev_wall: { kind: "Evidence", title: "Emi's wall", text: "Dates, accounts, and two surnames: Takahashi and Kurosawa." },
  ev_zerofile: { kind: "Evidence", title: "Project Zero header", text: "Architect: H. Kurosawa. Investigator: K. Takahashi. Protected witness: E. Mizuno." },
  ev_kuroi: { kind: "Relationships", title: "Akira, Kenji and Kuroi", text: "Once friends. Kuroi helped Kenji stage his death and has kept the secret since." },
  ev_three: { kind: "Relationships", title: "Three families, one file", text: "Ren, Goro and Mika were not brought together by chance." },
  ev_family: { kind: "Relationships", title: "Fathers and sisters", text: "Kenji hid to protect Ren. Emi walked in on purpose. Hiroshi stayed, for reasons that are not all noble." },
  ev_hbackup: { kind: "Recordings", title: "Abandoned phone", text: "A message that never reached Mika.", lines: ["ev_e"] },
  ev_caller: { kind: "Recordings", title: "Unknown caller", text: "A voice that knows about the funeral.", lines: ["ev_a"] },
  ev_caller2: { kind: "Recordings", title: "Unknown caller, again", text: "About a door, and who opened it.", lines: ["ev_a2"] },
  ev_sedan: { kind: "Events", title: "The black sedan", text: "Followed at a distance, then turned away. It did not want a fight." },
  ev_paper: { kind: "Events", title: "Newspaper", text: "Your night's work, printed as 'gang infighting'. The byline belongs to a Sato foundation paper." },
  ev_witness: { kind: "Events", title: "Witness at the port", text: "An older man photographed the warehouse every night before the fire." },
  ev_advice: { kind: "Events", title: "A chance meeting", text: "Someone from the file found you first." },
};

export const ENDINGS = {
  dawn: { title: "THE DAWN", sub: "Black Veil is exposed, and the network comes apart.", lines: ["end_dawn1", "end_dawn2"] },
  king: { title: "THE NEW KING", sub: "The three of you hold the switch now.", lines: ["end_king1", "end_king2"] },
  betrayal: { title: "THE LAST BETRAYAL", sub: "Mika keeps Project Zero. The three go separate ways.", lines: ["end_betray1", "end_betray2"] },
} as const;
export type EndingId = keyof typeof ENDINGS;
