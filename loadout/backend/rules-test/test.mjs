// Security-rule tests for Loadout and Loadout Gaming. Run with `npm test` in this folder (needs Java for the emulator).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, collection, collectionGroup, query, where, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, deleteField,
} from "firebase/firestore";

const rules = readFileSync(fileURLToPath(new URL("../firestore.rules", import.meta.url)), "utf8");
const env = await initializeTestEnvironment({ projectId: "demo-loadout", firestore: { rules, host: "127.0.0.1", port: 8080 } });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok  " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + (e && e.message ? e.message.split("\n")[0] : e)); }
}
const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const profile = (name) => ({ name, color: "#8898ff", status: "online", playing: null, photo: null, lastSeen: serverTimestamp(), created: serverTimestamp() });

async function createServer(fs, uid, sid, code) {
  const b = writeBatch(fs);
  b.set(doc(fs, "g_servers", sid), { name: "Squad", ownerId: uid, icon: "S", color: "#2b44e8", inviteCode: code, created: serverTimestamp() });
  b.set(doc(fs, "g_servers", sid, "members", uid), { uid, role: "owner", joined: serverTimestamp() });
  b.set(doc(fs, "g_invites", code), { serverId: sid, created: serverTimestamp() });
  b.set(doc(fs, "g_servers", sid, "channels", "general"), { name: "general", topic: "", position: 0, created: serverTimestamp() });
  return b.commit();
}
const msg = (uid, text, extra = {}) => ({ authorId: uid, text, created: serverTimestamp(), ...extra });

console.log("Loadout");
await test("nobody can give themselves Pro", () => assertFails(setDoc(doc(db("alice"), "customers", "alice"), { pro: true })));
await test("you can read your own Pro status", () => assertSucceeds(getDoc(doc(db("alice"), "customers", "alice"))));
await test("you can't read someone else's Pro status", () => assertFails(getDoc(doc(db("alice"), "customers", "bob"))));
await test("non-Pro users can't sync a library", () => assertFails(setDoc(doc(db("alice"), "users", "alice"), { library: {}, ratings: {}, updated: "x" })));
await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "customers", "pro1"), { pro: true }));
await test("Pro users can sync their library", () => assertSucceeds(setDoc(doc(db("pro1"), "users", "pro1"), { library: {}, ratings: {}, updated: "x" })));

console.log("Profiles");
await test("signed-out visitors can't read profiles", () => assertFails(getDoc(doc(db(null), "g_users", "alice"))));
await test("you can create your own profile", () => assertSucceeds(setDoc(doc(db("alice"), "g_users", "alice"), profile("Alice"))));
await test("you can't write someone else's profile", () => assertFails(setDoc(doc(db("alice"), "g_users", "bob"), profile("Bob"))));
await test("profile names need 2-32 characters", () => assertFails(setDoc(doc(db("alice"), "g_users", "alice"), profile("A"))));
await test("profiles can't hold extra fields", () => assertFails(setDoc(doc(db("alice"), "g_users", "alice"), { ...profile("Alice"), admin: true })));
await test("signed-in users can read profiles", () => assertSucceeds(getDoc(doc(db("bob"), "g_users", "alice"))));
await test("block lists are private", () => assertFails(getDoc(doc(db("bob"), "g_users", "alice", "private", "blocks"))));

console.log("Servers");
await test("you can create a server you own", () => assertSucceeds(createServer(db("alice"), "alice", "s1", "INVITE01")));
await test("you can't create a server owned by someone else", () => assertFails(setDoc(doc(db("alice"), "g_servers", "s2"), { name: "Nope", ownerId: "bob", icon: "N", color: "#000000", inviteCode: "ABCDEFGH", created: serverTimestamp() })));
await test("non-members can't read a server", () => assertFails(getDoc(doc(db("bob"), "g_servers", "s1"))));
await test("non-members can't read messages", () => assertFails(getDocs(collection(db("bob"), "g_servers", "s1", "channels", "general", "messages"))));
await test("you can't join without an invite", () => assertFails(setDoc(doc(db("bob"), "g_servers", "s1", "members", "bob"), { uid: "bob", role: "member", joined: serverTimestamp() })));
await test("you can't join as owner", () => assertFails(setDoc(doc(db("bob"), "g_servers", "s1", "members", "bob"), { uid: "bob", role: "owner", joined: serverTimestamp() })));
await test("you can't join with a wrong code", () => assertFails(setDoc(doc(db("bob"), "g_servers", "s1", "members", "bob"), { uid: "bob", role: "member", invite: "WRONG000", joined: serverTimestamp() })));
await test("you can look up an invite code", () => assertSucceeds(getDoc(doc(db("bob"), "g_invites", "INVITE01"))));
await test("you can't list invite codes", () => assertFails(getDocs(collection(db("bob"), "g_invites"))));
await test("you can join with a valid invite", () => assertSucceeds(setDoc(doc(db("bob"), "g_servers", "s1", "members", "bob"), { uid: "bob", role: "member", invite: "INVITE01", joined: serverTimestamp() })));
await test("members can read the server", () => assertSucceeds(getDoc(doc(db("bob"), "g_servers", "s1"))));
await test("you can list your own servers", () => assertSucceeds(getDocs(query(collectionGroup(db("bob"), "members"), where("uid", "==", "bob")))));
await test("you can't list other people's servers", () => assertFails(getDocs(query(collectionGroup(db("bob"), "members"), where("uid", "==", "alice")))));
await test("members can't rename the server", () => assertFails(updateDoc(doc(db("bob"), "g_servers", "s1"), { name: "Taken over" })));
await test("members can't create channels", () => assertFails(setDoc(doc(db("bob"), "g_servers", "s1", "channels", "x"), { name: "x", topic: "", position: 1, created: serverTimestamp() })));
await test("the owner can create channels", () => assertSucceeds(setDoc(doc(db("alice"), "g_servers", "s1", "channels", "lfg"), { name: "looking-for-group", topic: "Find a squad", position: 1, created: serverTimestamp() })));
await test("channel names must be lowercase words", () => assertFails(setDoc(doc(db("alice"), "g_servers", "s1", "channels", "y"), { name: "Bad Name!", topic: "", position: 2, created: serverTimestamp() })));

console.log("Messages");
const gen = (uid) => collection(db(uid), "g_servers", "s1", "channels", "general", "messages");
await test("members can post", () => assertSucceeds(setDoc(doc(gen("bob"), "m1"), msg("bob", "gg everyone"))));
await test("members can bump the channel's last-message time", () => assertSucceeds(updateDoc(doc(db("bob"), "g_servers", "s1", "channels", "general"), { lastMessageAt: serverTimestamp() })));
await test("members can't rename channels while bumping", () => assertFails(updateDoc(doc(db("bob"), "g_servers", "s1", "channels", "general"), { name: "hacked", lastMessageAt: serverTimestamp() })));
await test("you can't post as someone else", () => assertFails(setDoc(doc(gen("bob"), "m2"), msg("alice", "I'm Alice"))));
await test("you can't fake the time", () => assertFails(setDoc(doc(gen("bob"), "m3"), { authorId: "bob", text: "hi", created: new Date(2000, 0, 1) })));
await test("messages are limited to 2000 characters", () => assertFails(setDoc(doc(gen("bob"), "m4"), msg("bob", "x".repeat(2001)))));
await test("empty messages are refused", () => assertFails(setDoc(doc(gen("bob"), "m5"), msg("bob", ""))));
await test("looking-for-group posts work", () => assertSucceeds(setDoc(doc(gen("bob"), "m6"), msg("bob", "", { lfg: { game: "Helldivers 2", platform: "PC", slots: 3, note: "mic on" } }))));
await test("broken looking-for-group posts are refused", () => assertFails(setDoc(doc(gen("bob"), "m7"), msg("bob", "", { lfg: { game: "", platform: "PC", slots: 99, note: "" } }))));
await test("non-members can't post", () => assertFails(setDoc(doc(gen("carol"), "m8"), msg("carol", "let me in"))));
await test("authors can edit their message", () => assertSucceeds(updateDoc(doc(gen("bob"), "m1"), { text: "gg all", edited: serverTimestamp() })));
await test("others can't edit it", () => assertFails(updateDoc(doc(gen("alice"), "m1"), { text: "bob is bad", edited: serverTimestamp() })));
await test("members can add their own reaction", () => assertSucceeds(updateDoc(doc(gen("alice"), "m1"), { "reactions.alice": ["🔥"] })));
await test("members can't change someone else's reaction", () => assertFails(updateDoc(doc(gen("alice"), "m1"), { "reactions.bob": ["👎"] })));
await test("reacting can't change the text", () => assertFails(updateDoc(doc(gen("alice"), "m1"), { "reactions.alice": ["🔥", "💯"], text: "changed" })));
await test("members can remove their own reaction", () => assertSucceeds(updateDoc(doc(gen("alice"), "m1"), { "reactions.alice": deleteField() })));
await test("others can't delete a member's message", () => assertFails(deleteDoc(doc(gen("carol"), "m1"))));
await test("the server owner can delete any message", () => assertSucceeds(deleteDoc(doc(gen("alice"), "m6"))));
await test("authors can delete their own message", () => assertSucceeds(deleteDoc(doc(gen("bob"), "m1"))));
await test("you can show yourself typing", () => assertSucceeds(setDoc(doc(db("bob"), "g_servers", "s1", "channels", "general", "typing", "bob"), { at: serverTimestamp() })));
await test("you can't show someone else typing", () => assertFails(setDoc(doc(db("bob"), "g_servers", "s1", "channels", "general", "typing", "alice"), { at: serverTimestamp() })));

console.log("Moderation");
await test("members can't kick others", () => assertFails(deleteDoc(doc(db("bob"), "g_servers", "s1", "members", "alice"))));
await test("the owner can ban", () => assertSucceeds(setDoc(doc(db("alice"), "g_servers", "s1", "bans", "bob"), { by: "alice", at: serverTimestamp() })));
await test("the owner can kick", () => assertSucceeds(deleteDoc(doc(db("alice"), "g_servers", "s1", "members", "bob"))));
await test("banned users can't rejoin with the invite", () => assertFails(setDoc(doc(db("bob"), "g_servers", "s1", "members", "bob"), { uid: "bob", role: "member", invite: "INVITE01", joined: serverTimestamp() })));
await test("kicked users can't read the server", () => assertFails(getDoc(doc(db("bob"), "g_servers", "s1"))));
await test("anyone signed in can report a message", () => assertSucceeds(setDoc(doc(db("bob"), "g_reports", "r1"), { reporter: "bob", where: "g_servers/s1/channels/general", messageId: "m1", authorId: "alice", text: "x", reason: "spam", at: serverTimestamp() })));
await test("reports can't be read from the app", () => assertFails(getDoc(doc(db("bob"), "g_reports", "r1"))));

console.log("Direct messages");
await test("you can start a DM with someone", () => assertSucceeds(setDoc(doc(db("alice"), "g_dms", "alice_carol"), { members: ["alice", "carol"], updated: serverTimestamp(), lastText: "", lastAuthor: "alice" })));
await test("you can't create a DM between two other people", () => assertFails(setDoc(doc(db("alice"), "g_dms", "bob_carol"), { members: ["bob", "carol"], updated: serverTimestamp(), lastText: "", lastAuthor: "alice" })));
await test("DM ids must match their members", () => assertFails(setDoc(doc(db("alice"), "g_dms", "zzz"), { members: ["alice", "dave"], updated: serverTimestamp(), lastText: "", lastAuthor: "alice" })));
await test("both people can message", () => assertSucceeds(setDoc(doc(db("carol"), "g_dms", "alice_carol", "messages", "d1"), msg("carol", "hey"))));
await test("outsiders can't read a DM", () => assertFails(getDocs(collection(db("bob"), "g_dms", "alice_carol", "messages"))));
await test("outsiders can't post in a DM", () => assertFails(setDoc(doc(db("bob"), "g_dms", "alice_carol", "messages", "d2"), msg("bob", "hi"))));
await test("you can list your DMs", () => assertSucceeds(getDocs(query(collection(db("alice"), "g_dms"), where("members", "array-contains", "alice")))));
await test("you can't list someone else's DMs", () => assertFails(getDocs(query(collection(db("bob"), "g_dms"), where("members", "array-contains", "alice")))));

console.log("Deleting a server");
await test("members can't delete the server", () => assertFails(deleteDoc(doc(db("carol"), "g_servers", "s1"))));
await test("the owner can delete the server", () => assertSucceeds(deleteDoc(doc(db("alice"), "g_servers", "s1"))));

await env.cleanup();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
