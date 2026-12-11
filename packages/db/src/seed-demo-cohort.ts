/**
 * Seeds a realistic DEMO COHORT with history: 1 admin, 3 mentors and 5 learners in a
 * team workspace, with learning paths, assignments, progress spread over the last
 * weeks, tasks, feedback, quizzes (some taken), past + upcoming mentoring sessions,
 * message threads and notifications.
 *
 * Passwords are generated randomly on each run and printed ONCE to this terminal —
 * they are never stored in the repository (the repo is public). Re-running only
 * resets the 9 demo accounts' passwords; history is created the first time.
 *
 * Usage (DATABASE_URL must point at the target database):
 *   corepack pnpm -C packages/db exec tsx src/seed-demo-cohort.ts --yes
 *   corepack pnpm -C packages/db exec tsx src/seed-demo-cohort.ts --yes --org=innovation-academy
 *
 * Default workspace: "Pleyad Demo Academy" (slug pleyad-demo), created if missing,
 * so demo data never mixes with a real organization's members or analytics.
 */
import "dotenv/config";
import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "./client";
import {
  coachingRepo,
  mentorshipRepo,
  messagesRepo,
  notificationsRepo,
  organizationsRepo,
  pathsRepo,
  quizzesRepo,
  sessionsRepo,
  usersRepo,
} from "./index";
import {
  learnerTasks,
  memberships,
  mentorFeedback,
  mentoringSessions,
  messages,
  organizations,
  pathAssignments,
  quizAttempts,
  quizzes,
  userActivities,
  users,
} from "./schema";
import type { Dimension, User } from "./schema";
import type { TenantContext } from "./repositories/context";

// ── Password hashing — MUST match apps/platform/server/auth/password.ts ───────
// (same scrypt params and "<hashHex>.<saltHex>" format, so the app's login verifies it)
const scryptAsync = promisify(scrypt);
async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const buf = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${buf.toString("hex")}.${salt}`;
}

/** 12 chars, no look-alikes (0/O, 1/l/I), always letters + digits. */
function generatePassword() {
  const letters = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const all = letters + digits;
  const bytes = randomBytes(12);
  const chars = Array.from(bytes, (b) => all[b % all.length]!);
  chars[3] = digits[bytes[3]! % digits.length]!;
  chars[8] = letters[bytes[8]! % letters.length]!;
  return chars.join("");
}

// ── Time helpers ───────────────────────────────────────────────────────────
const DAY = 86_400_000;
const NOW = Date.now();
const daysAgo = (d: number, hour = 10) => {
  const t = new Date(NOW - d * DAY);
  t.setHours(hour, (d * 17) % 60, 0, 0);
  return t;
};
const daysFromNow = (d: number, hour = 15) => {
  const t = new Date(NOW + d * DAY);
  t.setHours(hour, 0, 0, 0);
  return t;
};

// ── Cohort definition ──────────────────────────────────────────────────────
const DOMAIN = "pleyad-demo.test";

const ADMIN = { key: "admin", name: "Demo Admin", email: `admin@${DOMAIN}`, joined: 45 };

const MENTORS = [
  {
    key: "mentor1",
    name: "Mentor 1",
    email: `mentor1@${DOMAIN}`,
    joined: 40,
    profile: {
      headline: "Full-stack developer · web & Python",
      bio: "Ten years building web products. I help beginners go from first HTML page to shipping real projects.",
      expertise: ["Web development", "JavaScript", "Python"],
      languages: ["English", "French"],
      availabilityNote: "Weekdays 17:00–20:00",
    },
  },
  {
    key: "mentor2",
    name: "Mentor 2",
    email: `mentor2@${DOMAIN}`,
    joined: 38,
    profile: {
      headline: "Career coach · communication & interviews",
      bio: "Former recruiter. I coach learners on speaking with confidence and landing their first role.",
      expertise: ["Communication", "Interview prep", "Soft skills"],
      languages: ["French", "English", "Arabic"],
      availabilityNote: "Tue & Thu mornings",
    },
  },
  {
    key: "mentor3",
    name: "Mentor 3",
    email: `mentor3@${DOMAIN}`,
    joined: 36,
    profile: {
      headline: "Data analyst · SQL & productivity",
      bio: "I work with data every day and love helping people build structured learning habits.",
      expertise: ["SQL", "Data analysis", "Time management"],
      languages: ["English"],
      availabilityNote: "Flexible — message me",
    },
  },
] as const;

type MentorKey = (typeof MENTORS)[number]["key"];

type PathKey = "web" | "python" | "career" | "leadership";
const PATHS: Record<
  PathKey,
  { title: string; description: string; dimensions: Dimension[]; author: MentorKey; items: { title: string; videoId: string }[] }
> = {
  web: {
    title: "Web Development Foundations",
    description: "HTML, CSS and JavaScript from zero — build and style your first web pages.",
    dimensions: ["knowledge", "skills"],
    author: "mentor1",
    items: [
      { title: "HTML Crash Course", videoId: "qz0aGYrrlhU" },
      { title: "Learn CSS in 20 Minutes", videoId: "1PnVor36_40" },
      { title: "JavaScript for Beginners", videoId: "W6NZfCO5SIk" },
    ],
  },
  python: {
    title: "Programming & Data with Python",
    description: "Core programming concepts, Python, and querying data with SQL.",
    dimensions: ["knowledge", "skills"],
    author: "mentor3",
    items: [
      { title: "Introduction to Programming & Computer Science", videoId: "zOjov-2OZ0E" },
      { title: "Learn Python — Full Course", videoId: "rfscVS0vtbw" },
      { title: "SQL — Full Database Course", videoId: "HXV3zeQKqGY" },
    ],
  },
  career: {
    title: "Communication & Career Readiness",
    description: "Speak clearly, think on your feet, and answer the classic interview questions.",
    dimensions: ["human_development", "skills"],
    author: "mentor2",
    items: [
      { title: "How to Speak So That People Want to Listen", videoId: "eIho2S0ZahI" },
      { title: "Think Fast, Talk Smart", videoId: "HAnw168huqA" },
      { title: "Tell Me About Yourself — a good answer", videoId: "kayOhGRcNt4" },
    ],
  },
  leadership: {
    title: "Personal Effectiveness & Leadership",
    description: "Own your time, find your why, and understand the business basics.",
    dimensions: ["human_development", "knowledge"],
    author: "mentor2",
    items: [
      { title: "How to Gain Control of Your Free Time", videoId: "n3kNlFMXslo" },
      { title: "Start With Why", videoId: "u4ZoJKF_VuA" },
      { title: "Accounting Basics", videoId: "yYX4bvQSqbo" },
    ],
  },
};

/** Per learner: mentor, join date, last-seen, and per-path item progress (0–100). */
const LEARNERS: {
  key: string;
  name: string;
  email: string;
  mentor: MentorKey;
  joined: number;
  lastSeen: number;
  paths: Partial<Record<PathKey, { progress: number[]; dueIn: number | null }>>;
}[] = [
  {
    key: "learner1", name: "Learner 1", email: `learner1@${DOMAIN}`, mentor: "mentor1", joined: 35, lastSeen: 0,
    paths: {
      web: { progress: [100, 100, 100], dueIn: null },
      python: { progress: [100, 60, 0], dueIn: 10 },
      career: { progress: [100, 40, 0], dueIn: 14 },
    },
  },
  {
    key: "learner2", name: "Learner 2", email: `learner2@${DOMAIN}`, mentor: "mentor1", joined: 30, lastSeen: 2,
    paths: {
      web: { progress: [100, 70, 0], dueIn: 6 },
      python: { progress: [30, 0, 0], dueIn: 20 },
    },
  },
  {
    key: "learner3", name: "Learner 3", email: `learner3@${DOMAIN}`, mentor: "mentor2", joined: 28, lastSeen: 3,
    paths: {
      web: { progress: [100, 100, 50], dueIn: 5 },
      career: { progress: [100, 0, 0], dueIn: 12 },
    },
  },
  {
    // At risk: low progress, inactive for 12 days, an overdue path.
    key: "learner4", name: "Learner 4", email: `learner4@${DOMAIN}`, mentor: "mentor2", joined: 25, lastSeen: 12,
    paths: {
      web: { progress: [20, 0, 0], dueIn: -3 },
      career: { progress: [0, 0, 0], dueIn: 9 },
    },
  },
  {
    // Newcomer: joined 4 days ago.
    key: "learner5", name: "Learner 5", email: `learner5@${DOMAIN}`, mentor: "mentor3", joined: 4, lastSeen: 1,
    paths: {
      web: { progress: [40, 0, 0], dueIn: 21 },
      leadership: { progress: [0, 0, 0], dueIn: 28 },
    },
  },
];

const WEB_QUIZ = [
  { prompt: "What does HTML stand for?", options: ["HyperText Markup Language", "High Tech Modern Language", "Home Tool Markup Language"], correctIndex: 0 },
  { prompt: "Which language styles a web page?", options: ["Python", "CSS", "SQL"], correctIndex: 1 },
  { prompt: "Which keyword declares a constant in JavaScript?", options: ["var", "let", "const"], correctIndex: 2 },
];
const CAREER_QUIZ = [
  { prompt: "A strong 'Tell me about yourself' answer should be…", options: ["Your full life story", "A short present–past–future pitch", "A list of hobbies"], correctIndex: 1 },
  { prompt: "When put on the spot, a good first step is to…", options: ["Pause and structure your answer", "Talk as fast as possible", "Change the subject"], correctIndex: 0 },
];

// ── Helpers ────────────────────────────────────────────────────────────────
type Account = { role: string; name: string; email: string; password: string };

async function ensureAccount(name: string, email: string, password: string, createdAt: Date) {
  const passwordHash = await hashPassword(password);
  const existing = await usersRepo.getUserByEmail(db, email);
  if (existing) {
    await usersRepo.setPassword(db, existing.id, passwordHash);
    return { user: existing, created: false };
  }
  const user = await usersRepo.createUser(db, { name, email, passwordHash });
  // Mirror registration: every user gets a personal workspace.
  await organizationsRepo.createPersonalWorkspace(db, user);
  await db.update(users).set({ createdAt }).where(eq(users.id, user.id));
  return { user, created: true };
}

async function joinAs(userId: number, orgId: number, role: "admin" | "mentor" | "member", joinedAt: Date) {
  await organizationsRepo.joinOrganization(db, userId, orgId, role);
  await organizationsRepo.setMembershipRole(db, userId, orgId, role);
  await db
    .update(memberships)
    .set({ createdAt: joinedAt })
    .where(and(eq(memberships.userId, userId), eq(memberships.organizationId, orgId)));
}

/**
 * The app shows "last active" as the newest lastActivityAt among a learner's
 * path items, so move that newest activity to the intended last-seen date.
 */
async function setLastActive(learnerId: number, resourceIds: number[], at: Date) {
  if (resourceIds.length === 0) return;
  const [latest] = await db
    .select()
    .from(userActivities)
    .where(and(eq(userActivities.userId, learnerId), inArray(userActivities.resourceId, resourceIds)))
    .orderBy(desc(userActivities.lastActivityAt))
    .limit(1);
  if (!latest) return;
  await db
    .update(userActivities)
    .set({ lastActivityAt: at, completedAt: latest.completedAt ? at : null })
    .where(eq(userActivities.id, latest.id));
}

async function ensureOrg(slug: string | null) {
  if (slug) {
    const org = await organizationsRepo.getOrganizationBySlug(db, slug);
    if (!org) throw new Error(`Organization '${slug}' not found.`);
    return org;
  }
  const existing = await organizationsRepo.getOrganizationBySlug(db, "pleyad-demo");
  if (existing) return existing;
  await db.insert(organizations).values({
    slug: "pleyad-demo",
    name: "Pleyad Demo Academy",
    type: "team",
    plan: "free",
  });
  const created = await organizationsRepo.getOrganizationBySlug(db, "pleyad-demo");
  if (!created) throw new Error("Failed to create the demo workspace");
  return created;
}

// ── Main ───────────────────────────────────────────────────────────────────
async function main() {
  const args = process.argv.slice(2);
  const orgArg = args.find((a) => a.startsWith("--org="))?.slice("--org=".length) ?? null;

  const target = new URL(process.env.DATABASE_URL!.trim().replace(/^['"]|['"]$/g, ""));
  console.log(`Target database: ${target.hostname} / ${target.pathname.replace(/^\//, "")}`);
  console.log(`Workspace: ${orgArg ?? "pleyad-demo (Pleyad Demo Academy)"}`);
  if (!args.includes("--yes")) {
    console.log("\nNothing written. Re-run with --yes to seed this database.");
    process.exit(0);
  }

  const org = await ensureOrg(orgArg);
  const accounts: Account[] = [];

  // Accounts (passwords are new on every run).
  const adminPw = generatePassword();
  const admin = await ensureAccount(ADMIN.name, ADMIN.email, adminPw, daysAgo(ADMIN.joined));
  accounts.push({ role: "Admin", name: ADMIN.name, email: ADMIN.email, password: adminPw });

  const mentorUsers = {} as Record<MentorKey, User>;
  for (const m of MENTORS) {
    const pw = generatePassword();
    const { user } = await ensureAccount(m.name, m.email, pw, daysAgo(m.joined));
    mentorUsers[m.key] = user;
    accounts.push({ role: "Mentor", name: m.name, email: m.email, password: pw });
  }

  const learnerUsers: Record<string, User> = {};
  let alreadySeeded = false;
  for (const l of LEARNERS) {
    const pw = generatePassword();
    const { user } = await ensureAccount(l.name, l.email, pw, daysAgo(l.joined));
    learnerUsers[l.key] = user;
    accounts.push({ role: "Learner", name: l.name, email: l.email, password: pw });
    if (l.key === "learner1") {
      alreadySeeded = Boolean(await organizationsRepo.getMembership(db, user.id, org.id));
    }
  }

  if (alreadySeeded) {
    console.log("\nHistory already exists in this workspace — passwords were reset only.");
  } else {
    await seedHistory(org.id, admin.user, mentorUsers, learnerUsers);
    console.log("\n✓ Demo history created.");
  }

  // Sign-in recency for the directory/analytics views.
  await db.update(users).set({ lastSignedInAt: daysAgo(0, 9) }).where(eq(users.id, admin.user.id));
  for (const m of MENTORS) {
    await db.update(users).set({ lastSignedInAt: daysAgo(1, 18) }).where(eq(users.id, mentorUsers[m.key].id));
  }
  for (const l of LEARNERS) {
    await db
      .update(users)
      .set({ lastSignedInAt: daysAgo(l.lastSeen, 19) })
      .where(eq(users.id, learnerUsers[l.key]!.id));
  }

  console.log(`\nWorkspace: ${org.name}`);
  console.log("Accounts (shown once — save them now):\n");
  for (const a of accounts) {
    console.log(`  ${a.role.padEnd(8)} ${a.name.padEnd(11)} ${a.email.padEnd(28)} ${a.password}`);
  }
  console.log("\nSign in, then use the workspace switcher to open the workspace above.");
  process.exit(0);
}

async function seedHistory(
  orgId: number,
  admin: User,
  mentorUsers: Record<MentorKey, User>,
  learnerUsers: Record<string, User>,
) {
  // Memberships with realistic join dates.
  await joinAs(admin.id, orgId, "admin", daysAgo(ADMIN.joined));
  for (const m of MENTORS) {
    await joinAs(mentorUsers[m.key].id, orgId, "mentor", daysAgo(m.joined));
    await usersRepo.updateMentorProfile(db, mentorUsers[m.key].id, { ...m.profile, expertise: [...m.profile.expertise], languages: [...m.profile.languages] });
  }
  for (const l of LEARNERS) {
    const learner = learnerUsers[l.key]!;
    await joinAs(learner.id, orgId, "member", daysAgo(l.joined));
    await mentorshipRepo.assignLearner(db, orgId, mentorUsers[l.mentor].id, learner.id);
  }

  // Learning paths, authored by mentors.
  const pathIds = {} as Record<PathKey, number>;
  const resourceIds = {} as Record<PathKey, number[]>;
  for (const [key, p] of Object.entries(PATHS) as [PathKey, (typeof PATHS)[PathKey]][]) {
    const author: TenantContext = { db, organizationId: orgId, userId: mentorUsers[p.author].id, role: "mentor" };
    const id = await pathsRepo.createPath(author, { title: p.title, description: p.description, dimensions: p.dimensions });
    pathIds[key] = id;
    resourceIds[key] = [];
    for (const item of p.items) {
      const r = await pathsRepo.addItemToPath(author, id, {
        title: item.title,
        platform: "youtube",
        url: `https://www.youtube.com/watch?v=${item.videoId}`,
      });
      resourceIds[key].push(r.resourceId);
    }
  }

  for (const l of LEARNERS) {
    const learner = learnerUsers[l.key]!;
    const mentor = mentorUsers[l.mentor];
    const learnerCtx: TenantContext = { db, organizationId: orgId, userId: learner.id, role: "member" };
    const span = Math.max(1, l.joined - l.lastSeen);

    // Assignments + progress spread between joining and last activity.
    let step = 0;
    for (const [pk, a] of Object.entries(l.paths) as [PathKey, { progress: number[]; dueIn: number | null }][]) {
      const assignedAt = daysAgo(Math.max(l.lastSeen, l.joined - 1 - step));
      await pathsRepo.assignPath(
        db,
        orgId,
        pathIds[pk],
        learner.id,
        mentor.id,
        a.dueIn === null ? null : daysFromNow(a.dueIn, 23),
      );
      await db
        .update(pathAssignments)
        .set({ createdAt: assignedAt })
        .where(and(eq(pathAssignments.collectionId, pathIds[pk]), eq(pathAssignments.learnerUserId, learner.id)));
      await notificationsRepo.notify(db, {
        organizationId: orgId,
        userId: learner.id,
        type: "path_assigned",
        title: "New learning path assigned",
        titleKey: "notifications.msg.pathAssignedTitle",
        body: PATHS[pk].title,
        linkTo: `/paths/${pathIds[pk]}`,
      });

      for (const [i, progress] of a.progress.entries()) {
        if (progress <= 0) continue;
        const resourceId = resourceIds[pk][i]!;
        await pathsRepo.setItemProgress(learnerCtx, resourceId, progress);
        const lastDay = l.lastSeen + Math.round(((a.progress.length - i) * span) / (a.progress.length + 2)) - step;
        const last = daysAgo(Math.max(l.lastSeen, lastDay), 19);
        await db
          .update(userActivities)
          .set({
            startedAt: new Date(last.getTime() - 2 * DAY),
            lastActivityAt: last,
            completedAt: progress >= 100 ? last : null,
            watchSeconds: Math.round(progress * 30),
          })
          .where(and(eq(userActivities.userId, learner.id), eq(userActivities.resourceId, resourceId)));
      }
      step++;
    }
    await setLastActive(
      learner.id,
      (Object.keys(l.paths) as PathKey[]).flatMap((pk) => resourceIds[pk]),
      daysAgo(l.lastSeen, 19),
    );

    // Mentoring sessions: one completed in the past, one upcoming.
    const pastId = await sessionsRepo.scheduleSession(db, {
      organizationId: orgId,
      mentorUserId: mentor.id,
      learnerUserId: learner.id,
      title: "Kick-off & goals",
      scheduledAt: daysAgo(Math.max(1, l.joined - 2), 16),
      durationMinutes: 30,
      createdByUserId: mentor.id,
    });
    await db.update(mentoringSessions).set({ status: "completed" }).where(eq(mentoringSessions.id, pastId));
    const upcoming = daysFromNow(1 + (LEARNERS.indexOf(l) % 4), 15 + (LEARNERS.indexOf(l) % 3));
    await sessionsRepo.scheduleSession(db, {
      organizationId: orgId,
      mentorUserId: mentor.id,
      learnerUserId: learner.id,
      title: l.lastSeen > 7 ? "Check-in: getting back on track" : "Weekly progress review",
      scheduledAt: upcoming,
      durationMinutes: 45,
      createdByUserId: mentor.id,
    });
    await notificationsRepo.notify(db, {
      organizationId: orgId,
      userId: learner.id,
      type: "session",
      title: "Mentoring session scheduled",
      titleKey: "notifications.msg.sessionScheduledTitle",
      body: `Weekly progress review · ${upcoming.toLocaleString()}`,
      bodyKey: "notifications.msg.sessionBody",
      params: { title: "Weekly progress review", at: upcoming.toISOString() },
      linkTo: "/schedule",
    });

    // Message thread (older messages read, the latest one unread).
    const thread: [User, string, number][] = [
      [mentor, `Welcome ${l.name}! I'm your mentor. Let's start with the first path — any questions, just write here.`, l.joined - 1],
      [learner, "Thank you! I've started the first lesson.", Math.max(l.lastSeen, l.joined - 2)],
      [mentor, l.lastSeen > 7 ? "I haven't seen activity for a while — is everything okay? Let's talk at our next session." : "Great progress this week, keep going!", Math.max(0, l.lastSeen - 1)],
    ];
    for (const [i, [from, body, d]] of thread.entries()) {
      const to = from.id === mentor.id ? learner : mentor;
      const id = await messagesRepo.sendMessage(db, {
        organizationId: orgId,
        senderUserId: from.id,
        recipientUserId: to.id,
        body,
      });
      const at = daysAgo(Math.max(0, d), 11 + i);
      await db
        .update(messages)
        .set({ createdAt: at, readAt: i < thread.length - 1 ? new Date(at.getTime() + 3_600_000) : null })
        .where(eq(messages.id, id));
    }
  }

  // Tasks: [learner, title, instructions, dueIn, done]
  const TASKS: [string, string, string, number, boolean][] = [
    ["learner1", "Build a personal landing page", "Use only HTML and CSS. Share the link when done.", -6, true],
    ["learner1", "Solve 5 Python exercises", "Loops, conditions and functions — post your solutions.", 4, false],
    ["learner2", "Build a personal landing page", "Use only HTML and CSS. Share the link when done.", 5, false],
    ["learner3", "Build a personal landing page", "Use only HTML and CSS. Share the link when done.", -4, true],
    ["learner3", "Record your 60-second self-introduction", "Present–past–future structure, max 60 seconds.", 6, false],
    ["learner4", "Record your 60-second self-introduction", "Present–past–future structure, max 60 seconds.", -3, false],
    ["learner5", "Set your learning goals for the month", "Write 3 goals and the time you'll dedicate each week.", 7, false],
  ];
  for (const [lk, title, instructions, dueIn, done] of TASKS) {
    const l = LEARNERS.find((x) => x.key === lk)!;
    const learner = learnerUsers[lk]!;
    const id = await coachingRepo.createTask(db, {
      organizationId: orgId,
      mentorUserId: mentorUsers[l.mentor].id,
      learnerUserId: learner.id,
      title,
      instructions,
      dueAt: daysFromNow(dueIn, 23),
    });
    await db.update(learnerTasks).set({ createdAt: daysAgo(Math.min(l.joined - 1, 10)) }).where(eq(learnerTasks.id, id));
    if (done) {
      await coachingRepo.setTaskStatus(db, orgId, id, learner.id, true);
      await db.update(learnerTasks).set({ completedAt: daysAgo(Math.abs(dueIn) + 1, 20) }).where(eq(learnerTasks.id, id));
    } else {
      await notificationsRepo.notify(db, {
        organizationId: orgId,
        userId: learner.id,
        type: "task",
        title: "New task assigned",
        titleKey: "notifications.msg.taskTitle",
        body: title,
        linkTo: "/mentoring",
      });
    }
  }

  // Feedback.
  const FEEDBACK: [string, string, number][] = [
    ["learner1", "Excellent momentum — you finished Web Foundations ahead of schedule. Next: keep a steady pace on Python.", 5],
    ["learner2", "Good consistency. Try to finish the CSS lesson before our next session.", 4],
    ["learner3", "Your landing page is clean and well structured. Well done!", 6],
    ["learner4", "You started well but we lost touch. Let's set a small, realistic weekly goal together.", 9],
  ];
  for (const [lk, body, d] of FEEDBACK) {
    const l = LEARNERS.find((x) => x.key === lk)!;
    const id = await coachingRepo.addFeedback(db, {
      organizationId: orgId,
      mentorUserId: mentorUsers[l.mentor].id,
      learnerUserId: learnerUsers[lk]!.id,
      body,
    });
    await db.update(mentorFeedback).set({ createdAt: daysAgo(d, 18) }).where(eq(mentorFeedback.id, id));
  }

  // Quizzes: [learner, title, questions, answers or null (not taken), takenDaysAgo]
  const QUIZZES: [string, string, typeof WEB_QUIZ, number[] | null, number][] = [
    ["learner1", "Web basics check", WEB_QUIZ, [0, 1, 2], 8],
    ["learner2", "Web basics check", WEB_QUIZ, [0, 1, 1], 3],
    ["learner3", "Web basics check", WEB_QUIZ, [0, 1, 2], 5],
    ["learner3", "Interview readiness", CAREER_QUIZ, [1, 0], 2],
    ["learner4", "Web basics check", WEB_QUIZ, null, 0],
    ["learner5", "Web basics check", WEB_QUIZ, null, 0],
  ];
  for (const [lk, title, questions, answers, d] of QUIZZES) {
    const l = LEARNERS.find((x) => x.key === lk)!;
    const learner = learnerUsers[lk]!;
    const quizId = await quizzesRepo.createQuiz(db, {
      organizationId: orgId,
      mentorUserId: mentorUsers[l.mentor].id,
      learnerUserId: learner.id,
      title,
      questions,
    });
    await db.update(quizzes).set({ createdAt: daysAgo(Math.min(l.joined - 1, d + 2)) }).where(eq(quizzes.id, quizId));
    if (answers) {
      await quizzesRepo.submitAttempt(db, orgId, quizId, learner.id, answers);
      await db.update(quizAttempts).set({ submittedAt: daysAgo(d, 20) }).where(eq(quizAttempts.quizId, quizId));
    } else {
      await notificationsRepo.notify(db, {
        organizationId: orgId,
        userId: learner.id,
        type: "quiz",
        title: "New quiz to take",
        titleKey: "notifications.msg.quizTitle",
        body: title,
        linkTo: "/mentoring",
      });
    }
  }
}

main().catch((e) => {
  console.error("SEED FAILED:", e);
  process.exit(1);
});
