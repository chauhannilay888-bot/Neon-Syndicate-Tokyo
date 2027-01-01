# Source of truth for all spoken lines: id|speaker|text. Run this, then generate.py.
import json, os
S = """
p_tv|tv|Police have recovered an unidentified body near Tokyo Bay. Detectives will not say whether it is connected to last week's fire at the port.
p_msg1|unknown|You don't know me. But I knew your father.
p_msg2|unknown|He didn't die because he was corrupt. He died because he discovered something he wasn't supposed to see.
p_msg3|unknown|If you want the truth, go to Shinjuku. Ask for Madame Kuroi.
p_msg4|unknown|One more thing. Don't trust anyone.
p_ren1|ren|Seven years. And now somebody remembers you, Dad?
p_ren2|ren|Fine. Shinjuku.
w_k1|kuroi|You asked for me by name. Most people are too sensible.
w_r1|ren|Ren Takahashi. Someone told me you knew my father.
w_k2|kuroi|Takahashi... It is a common enough name.
w_k3|kuroi|I don't discuss the dead with strangers. Work for me, and perhaps you will stop being one.
w_k4|kuroi|The Crimson Koi took one of our cars. It is sitting in Ginza. Bring it to the Akihabara garage.
w_r2|ren|And then we talk about him.
w_k5|kuroi|And then we see whether you are still alive.
w_k6|kuroi|Beautifully done. Your father drove like that too.
w_r3|ren|So you did know him.
w_k7|kuroi|Go home, Ren. Lock your door.
w_call1|kuroi|He's here.
w_call2|kuroi|Yes. Kenji's son.
g_k1|kuroi|Mister Mizuno. A man near Asakusa has something that belongs to me. Collect it.
g_g1|goro|You said you'd find my sister.
g_k2|kuroi|I said I would help you. You said you would serve. One of us is doing his part.
g_t1|thug|You're Mizuno. The big man from the night of that meeting.
g_g3|goro|What meeting?
g_t2|thug|The Zero meeting. The girl asked about you. Emi. She was taking pictures.
g_t3|thug|Nobody made her go. She walked in on her own.
g_g5|goro|If that's a lie, I'll be back.
m_m1|mika|Three weeks to find one account. Dad's company, paying a charity that doesn't exist.
m_m2|mika|You vanish the night I ask you about it. Very subtle, Hiroshi.
m_m3|mika|Security. Of course. Charities are famous for it.
m_m4|mika|Akira Sato. Philanthropist of the year. Signing for a ghost account. Happy new year to me.
m_m5|mika|There's a second reference. Port warehouse seven. Tonight.
t_r1|ren|Warehouse seven. Either it's the truth, or it's a very cheap trap.
t_g1|goro|Who sent you?
t_r2|ren|Funny. I was about to ask you that.
t_m1|mika|Gentlemen. If you're going to shoot each other, do it away from my laptop.
t_g2|goro|A girl with a computer.
t_m2|mika|A man with a neck. We all bring something.
t_r3|ren|My father investigated something called Project Zero.
t_g3|goro|My sister disappeared after a Zero meeting.
t_m3|mika|And my father's money pays for it. That's three of us. I hate coincidences.
t_r4|ren|It isn't one. Someone wanted us in the same room.
k_g1|goro|Where is Project Zero?
k_t1|thug|Daichi doesn't have it! He just does what the Veil pays for. Please.
k_t2|thug|Black Veil isn't a gang. It's the people who decide which gangs there are.
k_t3|thug|There's an operation coming. Eclipse. That's all I know.
k_g2|goro|Did the Veil take my sister?
k_t4|thug|The Veil doesn't take people like her. It recruits them.
e_m1|mika|Daichi's relay is in that yard. Give me a minute and don't let anyone shoot the expensive thing.
k_d1|daichi|You three make a lot of noise, for people who don't exist much longer.
e_m2|mika|Operation Eclipse. One switch. Bank records, police files, the news. They can rewrite a whole city overnight.
e_r1|ren|Where's Kuroi? She isn't answering.
e_g1|goro|Her office is empty. Her men are fighting over the chairs.
e_m3|mika|And someone just sent our three faces to every contractor in Tokyo.
h_r1|ren|Goro's pinned down. I'm getting him out.
h_g1|goro|About time. Drive, kid.
h_m1|mika|This was too organised for the Koi. Somebody is tidying up.
b_r1|ren|Dad's old evidence locker. Somebody paid the rent on it for seven years.
b_r2|ren|A hospital bracelet. Dated two days after his funeral.
b_r3|ren|And the account that was meant to prove he took bribes was opened a week after he died. It's forged.
b_ke|kenji|Case note. If you're hearing this, they've already decided what kind of man I was. Let them. Keep the boy out of it.
b_r4|ren|You kept me out of it. Look how well that worked.
n_g1|goro|This is where she slept. Notes on the wall. Names. Dates.
n_emi|emi|Goro, if you find this, don't come after me. Nobody took me. Someone had to get inside.
n_g2|goro|You stupid, brave girl.
n_g3|goro|Kurosawa. Takahashi. Both your names are on her wall.
c_m1|mika|My father's credentials opened Project Zero two hours ago.
c_m2|mika|Dead men don't log in, and missing men shouldn't.
c_m3|mika|Lead architect, Hiroshi Kurosawa. Lead investigator, Kenji Takahashi. Protected witness, Emi Mizuno.
c_r1|ren|Three families. We didn't meet. We were collected.
c_g1|goro|By who?
c_m4|mika|By whoever knew all three names. I can think of one woman.
o_k1|kuroi|Put the weapons down. If I wanted you dead, I've had several quiet weeks to arrange it.
o_r1|ren|You vanished.
o_k2|kuroi|I went to ask Akira Sato for your lives. We were friends once. Akira, Kenji and me.
o_r2|ren|And what did he want in exchange?
o_k3|kuroi|Kenji trusted us both. He was half right.
o_s1|sato|Good evening, children. I fund two hospitals and an orphanage. I dislike waste, and you three would be a waste.
o_s2|sato|Give me Miss Kurosawa's fragment. The Mizuno girl walks home. The detective gets his name back. Everyone sleeps.
o_m1|mika|How do you know about the fragment?
o_s3|sato|Ask your friends which of them might have mentioned it.
o_g1|goro|For Emi, I might have. I didn't. But I thought about it.
o_r3|ren|Kuroi. Is my father alive?
o_k4|kuroi|Yes.
o_r4|ren|How long have you known?
o_k5|kuroi|Since the night I helped him die.
o_r5|ren|You let me mourn him. For seven years.
o_k6|kuroi|You were alive to do it. That was the arrangement.
d_accept|ren|Tell Sato we'll trade. It buys us a door into his house.
d_refuse|ren|No deals. Not with him.
d_stall|ren|Tell him we're thinking about it. Let him wait.
x_r1|ren|Dad?
x_k1|kenji|You got tall.
x_r2|ren|Seven years, and that's what you've got? I got tall?
x_k2|kenji|I rehearsed this for a long time. None of it was any good.
x_r3|ren|I buried you.
x_k3|kenji|I know. I watched from across the road. It was the worst thing I've ever done, and I did it so they would stop looking at you.
x_k4|kenji|Sato starts Eclipse from the tower by the bay. Tonight. You'll need all three of you.
y_g1|goro|Emi. We're leaving.
y_e1|emi|It took me two years to make him trust me. You want to throw that away because you're worried?
y_g2|goro|Yes.
y_e2|emi|Then take the drive too. Every name he pays. After that, my big brother can carry me home.
z_m1|mika|Hi, Dad. Your password was my birthday. That's either sweet or extremely bad security.
z_h1|hiroshi|I built it to catch criminals, Mika. Sato showed me what else it could do, and I liked being needed.
z_m2|mika|You liked it more than coming home.
z_h2|hiroshi|I stayed because he knew where you lived. Both things are true.
z_h3|hiroshi|Here is the key to Eclipse. You can believe me or not.
d_trust|mika|Fine. I believe you. Don't make me regret it.
d_expose|mika|Your confession is recording. It goes out with everything else.
f_s1|sato|Do you know what happens to a city that learns everything at once? It burns. I am what keeps it calm.
f_r1|ren|You keep it quiet. It isn't the same thing.
f_m1|mika|Eclipse is stopped. Project Zero is on my screen. All of it. Whatever we do now, we can't take it back.
f_release|ren|Send it. Every name. Let Tokyo read it.
f_take|ren|If we release it, someone builds another Veil. We hold it. We decide.
f_keep|mika|No. Nobody gets this yet. Not them, and not you. I'm sorry.
end_dawn1|tv|Arrests continued across Tokyo this morning, as the Project Zero files named judges, bankers, and the philanthropist Akira Sato.
end_dawn2|kenji|They'll print a correction about me on page nine. Good enough. Come on. Breakfast.
end_king1|kuroi|Every throne in this city has just asked who sits on it now. Be careful how you answer, my dears.
end_king2|ren|We're not him... We're not him yet.
end_betray1|mika|Don't look for me. While I'm the one who has it, nobody can use you to get it.
end_betray2|goro|She'll come back. Or somebody will go for her first.
ev_a|unknown|You're asking the wrong people about the port. Ask who paid for the funeral.
ev_a2|unknown|The man's sister wasn't pulled into any car. She opened the door herself.
ev_d|civilian|You were at the port? A man took photographs there every night before the fire. Older. Walked like a policeman.
ev_e|hiroshi|Mika, if this reaches you, the backup is not where I told him it is. Happy birthday. I'm sorry I'm late again.
ev_f_k|kuroi|A word of advice. Sato never threatens anyone. He asks after their families.
ev_f_h|kenji|Keep walking, son. You didn't see an old man here.
ev_ren|ren|Someone is watching us.
"""
out = {}
for l in S.strip().splitlines():
    i, s, t = l.split("|", 2); out[i] = [s, t]
here = os.path.dirname(os.path.abspath(__file__))
os.makedirs(here + "/../../src/game/story", exist_ok=True)
json.dump(out, open(here + "/../../src/game/story/lines.json", "w"), indent=0)
print(len(out), "lines")
