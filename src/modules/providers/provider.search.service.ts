import { AppError } from "../../common/errors/app-error.ts";
import { generateJson } from "../../common/ai/gemini.ts";
import { countActiveCategoriesByIds } from "../service-categories/service-category.repository.ts";
import { findProvidersForSearch } from "./provider.repository.ts";
import type { SearchCandidate } from "./provider.repository.ts";
import { aiRankingSchema } from "./provider.schema.ts";
import type { SearchProvidersInput } from "./provider.schema.ts";

// How many providers the cheap filter hands to the AI. Keeps the prompt small
// and the cost predictable no matter how many providers exist.
const SHORTLIST_LIMIT = 30;

// Matches the provider profile view: only the top few skills are shown.
const MAX_DISPLAYED_SKILLS = 3;

// Short refs (p1, p2, ...) are sent to the AI instead of UUIDs: fewer tokens
// and the model is far less likely to garble them.
const refOf = (index: number) => `p${index + 1}`;

function toSearchResult(candidate: SearchCandidate, matchReason: string) {
  return {
    id: candidate.id,
    name: candidate.user.name,
    businessName: candidate.businessName,
    specialization: candidate.specialization,
    bio: candidate.bio,
    yearsOfExperience: candidate.yearsOfExperience,
    hourlyRate: candidate.hourlyRate,
    location: candidate.location,
    serviceCoverage: candidate.serviceCoverage,
    categories: candidate.categories.map((entry) => entry.category),
    serviceTypes: candidate.serviceTypes.map((entry) => entry.serviceType),
    skills: candidate.skills.slice(0, MAX_DISPLAYED_SKILLS).map((entry) => entry.skill),
    matchReason,
  };
}

// Asks the AI to order the shortlist by how well each provider fits the job.
// Returns refs in ranked order plus a short reason each. Best-effort: returns
// null if the AI is unavailable or unusable, and the caller falls back.
async function rankByAi(
  input: SearchProvidersInput,
  candidates: SearchCandidate[],
): Promise<{ order: string[]; reasons: Map<string, string> } | null> {
  const prompt = [
    "You match customers to home-service providers in Sri Lanka.",
    "",
    "The customer's job:",
    `  description: """${input.description}"""`,
    `  location: ${input.location}`,
    `  proposed pay for the whole job: ${input.proposedPay ?? "(not given)"}`,
    "",
    "Candidate providers:",
    candidates
      .map((c, i) =>
        [
          `  ${refOf(i)}`,
          `     specialization: ${c.specialization ?? "(none)"}`,
          `     service types: ${c.serviceTypes.map((t) => t.serviceType.name).join(", ") || "(none)"}`,
          `     skills: ${c.skills.map((s) => s.skill.name).join(", ") || "(none)"}`,
          `     experience: ${c.yearsOfExperience} years`,
          `     location: ${c.location} (${c.serviceCoverage})`,
        ].join("\n"),
      )
      .join("\n"),
    "",
    'Respond with JSON ONLY, shaped exactly as: {"ranking": [{"id": string, "reason": string}]}',
    "- Rank EVERY candidate, the best fit for the described job FIRST.",
    "- Judge mainly on how well their skills and service types match the description.",
    `- id MUST be one of the refs above (${refOf(0)}..${refOf(candidates.length - 1)}).`,
    "- reason: at most 15 words, explaining the match.",
  ].join("\n");

  let raw: unknown;
  try {
    raw = await generateJson(prompt);
  } catch {
    return null; // AI down/busy: fall back to the filtered order
  }

  const parsed = aiRankingSchema.safeParse(raw);
  if (!parsed.success) return null;

  const order: string[] = [];
  const reasons = new Map<string, string>();
  const seen = new Set<string>();
  for (const entry of parsed.data.ranking) {
    if (seen.has(entry.id)) continue; // AI repeated a provider
    seen.add(entry.id);
    order.push(entry.id);
    reasons.set(entry.id, entry.reason);
  }
  return { order, reasons };
}

// Customer search: filter exactly in the database, then let the AI order the
// shortlist. Nothing is saved — this is a live search.
export async function searchProviders(input: SearchProvidersInput) {
  const activeCategories = await countActiveCategoriesByIds([input.categoryId]);
  if (activeCategories !== 1) {
    throw new AppError(400, "Service category is invalid or inactive");
  }

  // Step 1: cheap, exact filter (approved + category + location).
  const candidates = await findProvidersForSearch({
    categoryId: input.categoryId,
    location: input.location,
    limit: SHORTLIST_LIMIT,
  });

  if (candidates.length === 0) {
    return { aiRanked: false, total: 0, providers: [] };
  }

  // Step 2: AI ranks only that shortlist.
  const ranked = await rankByAi(input, candidates);
  if (!ranked) {
    // Fallback: keep the filtered order so search never breaks.
    return {
      aiRanked: false,
      total: candidates.length,
      providers: candidates.map((c) => toSearchResult(c, "")),
    };
  }

  // Step 3: reorder by the AI, then append anyone it left out so no
  // eligible provider is silently dropped.
  const byRef = new Map(candidates.map((c, i) => [refOf(i), c]));
  const used = new Set<string>();
  const providers = [];

  for (const ref of ranked.order) {
    const candidate = byRef.get(ref);
    if (!candidate || used.has(ref)) continue; // unknown ref from the AI
    used.add(ref);
    providers.push(toSearchResult(candidate, ranked.reasons.get(ref) ?? ""));
  }
  candidates.forEach((candidate, i) => {
    if (used.has(refOf(i))) return;
    providers.push(toSearchResult(candidate, ""));
  });

  return { aiRanked: true, total: providers.length, providers };
}
