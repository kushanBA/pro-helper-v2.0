# Pro Helper 2.0: Mid Viva Presentation Guide

Use this file to build the mid viva slide deck. It covers what the project is, what has been built so far (backend status as of **14 Dec 2026**), what is left, and a slide-by-slide outline with speaker notes.

---

## 1. Project in one paragraph

**Pro Helper 2.0** is a service-provider marketplace that connects customers with providers (plumbers, electricians, appliance repair and similar trades). What sets it apart from a simple directory is AI support across the whole job:

- AI helps customers turn a vague request into a clear, confirmed job description.
- The system explains why each provider is recommended (explainable matching).
- AI helps customers compare quotations against the confirmed job requirements.

**Problem being solved**
1. Customers often don't know how to describe a job accurately.
2. Incomplete descriptions lead to unsuitable providers and misunderstandings.
3. Customers can't see why a provider is recommended.
4. Quotes are hard to compare when providers assume different things about the work.
5. Neither side has a clear record of the agreed scope and price.

**Aim:** build a traceable, AI-assisted workflow from job request → matching → quotation → booking → review, where AI output is always a suggestion the user can review and correct.

---

## 2. Architecture and tech stack

| Layer | Technology |
|---|---|
| Mobile client | Flutter |
| Backend API | Node.js + TypeScript + Express 5 (REST, versioned at `/api/v1`) |
| Database | PostgreSQL |
| ORM | Prisma 7 (with `@prisma/adapter-pg`), 8 migrations so far |
| Validation | Zod (request bodies **and** AI responses) |
| Auth | Custom JWT (`jose`), passwords hashed with Argon2 |
| AI | Google Gemini (JSON mode) behind its own adapter |
| File uploads | Multer + a storage abstraction (NIC images, work samples) |
| Security | `express-rate-limit` on login, register and AI endpoints |

**Backend structure:** modular, with each feature split into `routes → controller → service → repository → schema`. Shared code (errors, auth middleware, validation, storage, AI adapter) lives in `src/common/`.

Suggested diagram for the slide:

```
Flutter app
    │  HTTPS + JWT
    ▼
Express API (/api/v1)
    ├─ auth ─ users ─ providers ─ service-categories     ← built
    ├─ jobs/scoping ─ matching ─ quotations ─ bookings   ← planned
    │
    ├──► PostgreSQL (Prisma)
    ├──► Gemini AI adapter (timeout, retry, Zod-validated output)
    └──► File storage (NIC + work-sample images)
```

---

## 3. Current progress: what is done

### 3.1 Completed modules

| Module | Status | What works |
|---|---|---|
| **Authentication** | ✅ Done | Register (name, email, mobile, gender) and login. Argon2 password hashing, JWT access tokens, rate-limited endpoints, no password hash in responses. |
| **Users** | ✅ Done | `GET /users/me`. One account can switch between **Customer** and **Provider** mode (`PATCH /users/me/active-mode`). Provider access comes from having a provider profile, not from a role. |
| **Service categories** | ✅ Done | Public list of active categories with their service types, seeded from `prisma/seed.ts`. |
| **Provider onboarding** | ✅ Done | "Become a service provider": bio, experience, hourly rate, location, coverage (Island-wide / Nearby), categories, service types, skills. |
| **NIC verification (KYC)** | ✅ Done (provider side) | NIC number and front/back images uploaded as multipart. Stored in a separate, locked-down table and never sent to customers. Profile starts as `PENDING` until an admin approves it. |
| **AI profile suggestions** | ✅ Done | Gemini reads the provider's full draft profile and suggests a specialization, skills, categories and service types. Output is validated with Zod; the provider can edit everything before saving. |
| **Skills catalog** | ✅ Done | Shared, per-category skill catalog that grows as providers onboard. Normalised slugs stop AI wording from creating duplicate skills. |
| **Service-type tags** | ✅ Done | Admin-managed fine-grained tags under each category. AI may propose new ones, which are flagged `isAiGenerated` for admin review. These tags will be the common vocabulary for matching jobs to providers. |
| **Provider profile view/edit** | ✅ Done | `GET` / `PATCH /providers/me`. |
| **API docs for Flutter** | ✅ Done | `docs/API_FLUTTER.md`, `docs/API_PROVIDER_FLUTTER.md` |

### 3.2 In progress

- **Public provider listing** for the customer home screen (random/featured providers). A public-safe profile view is being added that leaves out NIC, email, phone and user ID.

### 3.3 Database so far

10 tables: `users`, `service_categories`, `service_types`, `skills`, `provider_profiles`, `provider_profile_categories`, `provider_profile_service_types`, `provider_profile_skills`, `provider_verifications`, `provider_work_samples`.

Show the ER diagram on a slide. You can generate it from `prisma/schema.prisma`, for example with `prisma-erd-generator` or dbdiagram.io.

### 3.4 Progress at a glance

| Area | Progress |
|---|---|
| Accounts and authentication | ██████████ 100% |
| Provider profiles and onboarding | █████████░ ~90% |
| Service categories / types / skills | █████████░ ~90% (admin review UI pending) |
| AI job scoping | ░░░░░░░░░░ 0% |
| Explainable matching | █░░░░░░░░░ ~10% (shared tag vocabulary in place) |
| Quotations and quote evaluation | ░░░░░░░░░░ 0% |
| Bookings and job tracking | ░░░░░░░░░░ 0% |
| Messaging, notifications, reviews | ░░░░░░░░░░ 0% |
| Admin (NIC approval, moderation) | ░░░░░░░░░░ 0% |
| Automated tests | ░░░░░░░░░░ 0% (test folder set up) |

**Overall:** roughly **30–35%** of the planned backend. The foundation (accounts, provider side, AI integration pattern, data model for matching) is complete. These percentages are estimates, so adjust them to match your own plan before presenting.

### 3.5 Timeline so far (from git history)

| Date | Milestone |
|---|---|
| 3–6 Nov 2026 | Project setup, folder structure, auth routes |
| 10–13 Nov | Login, registration with user details, Prisma + PostgreSQL |
| 15–16 Nov | Provider onboarding, file upload, NIC verification, first AI suggestions |
| 26 Nov | DB-backed service-type tags, AI tag suggestions |
| 1–8 Dec | AI suggestions from full profile, shared skills catalog, editable skills, provider API docs |
| Now | Public provider listing |

---

## 4. Remaining work and plan

Plan the order so that the **core research contribution** (AI scoping → explainable matching → quote evaluation) is finished first.

| Phase | Work | Target |
|---|---|---|
| 1 | Public provider listing, admin NIC approval | _fill in_ |
| 2 | **AI job scoping**: job drafts, AI extraction, clarification questions, customer confirmation | _fill in_ |
| 3 | **Explainable matching**: eligibility filter (category, service types, coverage, verified) → ranking → reasons per provider | _fill in_ |
| 4 | **Quotations + AI quote evaluation** against confirmed requirements | _fill in_ |
| 5 | Bookings, status history, reviews | _fill in_ |
| 6 | Messaging and notifications | _fill in_ |
| 7 | Testing, evaluation (AI accuracy, matching quality, user study), write-up | _fill in_ |

---

## 5. Challenges and how they were handled

| Challenge | Solution |
|---|---|
| AI output can be wrong or malformed | Every AI response is parsed as JSON and validated with Zod. Suggestions are never saved automatically; the user edits and confirms them. |
| Gemini is sometimes overloaded or rate-limited | 10 s timeout and up to 3 retries on 429/500/503. Other failures return a controlled 502/503 error instead of pretending AI worked. |
| AI kept inventing near-duplicate skills ("Pipe fixing" vs "pipe-fixing") | Shared skills catalog with normalised slugs, unique per category. |
| AI may invent service types that don't exist | Service types are admin-managed. AI-invented ones are flagged `isAiGenerated` for review. |
| One person can be both customer and provider | A single account with an `activeMode` switch. Provider permission comes from owning a provider profile, not from a role field. |
| NIC images are sensitive personal data | Kept in a separate table; only file paths are stored. Never included in customer-facing responses. |
| AI calls cost quota | Per-IP rate limit on the suggestion endpoint. |

---

## 6. Slide-by-slide outline (about 12–15 slides, 10–15 min)

| # | Slide | Content | Speaker notes |
|---|---|---|---|
| 1 | Title | Pro Helper 2.0, your name, ID, supervisor, date | — |
| 2 | Problem | The 5 problems from §1, ideally with one real-life example (a vague "my sink is leaking" request) | Why existing apps fall short: they only list nearby providers |
| 3 | Aim and objectives | Aim + 4–5 measurable objectives | Link each objective to a module |
| 4 | Proposed solution | The A→H workflow as one flow: Request → AI scoping → Confirm → Match → Quote → Evaluate → Book → Review | Mark which steps use AI |
| 5 | Related work / gap | 2–3 existing platforms and what they lack (explainability, quote comparison) | Keep it short |
| 6 | Architecture | Diagram from §2 | Explain the modular backend and the AI adapter |
| 7 | Tech stack | Table from §2 | Justify each choice in one line |
| 8 | Data model | ER diagram of the 10 tables | Point out service types as the shared vocabulary for matching |
| 9 | **Progress overview** | Progress bars from §3.4 + timeline §3.5 | This is the main slide, so spend time here |
| 10 | Completed: accounts and provider onboarding | Screens or API flow: register → login → become provider → NIC upload | |
| 11 | Completed: AI profile suggestions | Before/after: provider's bio → AI-suggested specialization, skills, tags | Stress validation and human-in-the-loop |
| 12 | Live demo | See §7 | Have a recorded backup video |
| 13 | Challenges | Top 3–4 from §5 | |
| 14 | Remaining work and timeline | Table from §4 (Gantt chart if possible) | Show the core contribution is next |
| 15 | Evaluation plan | How you'll measure AI scoping quality, matching relevance and usability | Examiners usually ask about this |
| 16 | Thank you / Q&A | — | — |

---

## 7. Demo plan

Run it from Postman/Bruno or the Flutter app. Prepare data with `npm run seed` beforehand.

1. `POST /api/v1/auth/register`: create a user.
2. `POST /api/v1/auth/login`: show the JWT.
3. `GET /api/v1/service-categories`: categories with their service types.
4. `POST /api/v1/providers/me/suggestions`: paste a provider bio and show the AI suggestions.
5. `POST /api/v1/providers/me` (multipart with NIC images): become a provider and show the `PENDING` status.
6. `PATCH /api/v1/users/me/active-mode`: switch to provider mode.
7. Show a validation error (for example a bio that is too short) to demonstrate the consistent error format.

**Backup:** record the demo in advance in case Wi-Fi or the Gemini API fails.

---

## 8. Likely viva questions (prepare answers)

- What is new here compared with existing service apps?
- How will matching be explainable? What factors and weights, and how will you validate them?
- How do you stop the AI from inventing facts about a job?
- What happens if the AI service is down?
- How will you evaluate the system (metrics, dataset, user study)?
- Why Gemini? Can it be swapped for another model? (Yes: it sits behind the `generateJson` adapter.)
- How is personal data (NIC) protected?
- Why one account with a mode switch instead of separate customer and provider accounts?
- Why are there no automated tests yet, and what is the testing plan?
- Is the remaining scope realistic for the time left?
