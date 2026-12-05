// ============================================
// Supabase Edge Function: compress
// Server-side AI transcript compression engine for Capsule Infinity
// Fully Autonomous, Self-Healing Dynamic Model Discovery Architecture
// Live Model Catalog Queries, Zero-Maintenance Failovers, Resilient Parsing
// ============================================

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY") || "";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const MONTHLY_FREE_LIMIT = 20;
const GEMINI_DAILY_CAP = 500;
const GROQ_DAILY_CAP = 2000;

// Provider call timeout & overall deadline guards (client aborts at 40s)
const PROVIDER_TIMEOUT_MS = 16000;
const MAX_ATTEMPTS_PER_PROVIDER = 3;
const OVERALL_DEADLINE_MS = 33000;
const PRIMARY_BUDGET_MS = 20000;

// ============================================================
// DYNAMIC SELF-HEALING LIVE MODEL DISCOVERY ENGINE
// Automatically queries Google & Groq live model catalogs at runtime.
// Automatically discovers newly added models & skips sunset ones.
// ============================================================

interface ModelCache {
  gemini: { models: string[]; lastFetched: number };
  groq: { models: string[]; lastFetched: number };
}

const modelCache: ModelCache = {
  gemini: { models: [], lastFetched: 0 },
  groq: { models: [], lastFetched: 0 },
};

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour cache

// Safe static fallbacks in case network to /models fails
const STATIC_GEMINI_FALLBACKS = [
  "gemini-2.5-flash",
  "gemini-1.5-flash",
  "gemini-2.0-flash",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
  "gemini-1.5-pro"
];

const STATIC_GROQ_FALLBACKS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "qwen/qwen3.6-27b",
  "deepseek-r1-distill-llama-70b",
  "gemma2-9b-it",
  "mixtral-8x7b-32768"
];

// Dynamically fetch live available models directly from Google AI Studio
async function getLiveGeminiModels(deadlineMs: number): Promise<string[]> {
  const now = Date.now();
  if (modelCache.gemini.models.length > 0 && (now - modelCache.gemini.lastFetched < CACHE_TTL_MS)) {
    return modelCache.gemini.models;
  }

  if (!GEMINI_API_KEY || (deadlineMs - now) < 8000) return STATIC_GEMINI_FALLBACKS;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${GEMINI_API_KEY}`, {
      signal: controller.signal
    }).finally(() => clearTimeout(timeout));

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.models)) {
        const discovered = data.models
          .filter((m: any) => {
            const name = (m.name || "").replace("models/", "");
            const methods = m.supportedGenerationMethods || [];
            const isText = methods.includes("generateContent");
            const isEmbedding = name.includes("embedding") || name.includes("aqa") || name.includes("transcribe");
            return isText && !isEmbedding;
          })
          .map((m: any) => (m.name || "").replace("models/", ""))
          .filter(Boolean);

        if (discovered.length > 0) {
          // Sort flash models first for maximum speed and token efficiency
          discovered.sort((a: string, b: string) => {
            const aFlash = a.includes("flash") ? 1 : 0;
            const bFlash = b.includes("flash") ? 1 : 0;
            return bFlash - aFlash;
          });

          console.log(`🌌 [Live Model Discovery] Found ${discovered.length} active Gemini models:`, discovered.slice(0, 5).join(", "));
          modelCache.gemini.models = discovered;
          modelCache.gemini.lastFetched = now;
          return discovered;
        }
      }
    }
  } catch (e: any) {
    console.warn(`[Live Model Discovery] Gemini models query failed (${e.message}), using fallback list.`);
  }

  return STATIC_GEMINI_FALLBACKS;
}

// Dynamically fetch live available models directly from GroqCloud API
async function getLiveGroqModels(deadlineMs: number): Promise<string[]> {
  const now = Date.now();
  if (modelCache.groq.models.length > 0 && (now - modelCache.groq.lastFetched < CACHE_TTL_MS)) {
    return modelCache.groq.models;
  }

  if (!GROQ_API_KEY || (deadlineMs - now) < 8000) return STATIC_GROQ_FALLBACKS;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: {
        "Authorization": `Bearer ${GROQ_API_KEY}`
      },
      signal: controller.signal
    }).finally(() => clearTimeout(timeout));

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.data)) {
        const discovered = data.data
          .filter((m: any) => {
            const id = m.id || "";
            const isAudio = id.includes("whisper") || id.includes("guard");
            return m.active !== false && !isAudio;
          })
          .map((m: any) => m.id)
          .filter(Boolean);

        if (discovered.length > 0) {
          // Prioritize versatile and instant models
          discovered.sort((a: string, b: string) => {
            const aScore = a.includes("instant") || a.includes("versatile") ? 2 : (a.includes("gpt-oss") ? 1 : 0);
            const bScore = b.includes("instant") || b.includes("versatile") ? 2 : (b.includes("gpt-oss") ? 1 : 0);
            return bScore - aScore;
          });

          console.log(`🎰 [Live Model Discovery] Found ${discovered.length} active Groq models:`, discovered.slice(0, 5).join(", "));
          modelCache.groq.models = discovered;
          modelCache.groq.lastFetched = now;
          return discovered;
        }
      }
    }
  } catch (e: any) {
    console.warn(`[Live Model Discovery] Groq models query failed (${e.message}), using fallback list.`);
  }

  return STATIC_GROQ_FALLBACKS;
}

const SYSTEM_PROMPT = `You are the compression engine for a context-capsule browser extension. You will receive a raw AI chat transcript. Extract ONLY information that is explicitly present in the transcript — never infer, assume, or fabricate details.

Output ONLY valid JSON matching this schema, nothing else:

{
  "status": "<string: current state of the conversation or task, e.g., 'In Progress' or 'Completed'>",
  "user_intent": "<1-2 sentences: what the user explicitly asked for or is trying to do, using their own words/topic>",
  "decisions": [
    {
      "text": "<specific decision, architecture choice, or solution>",
      "state": "<'decided' | 'proposed' | 'rejected'>"
    }
  ],
  "next_steps": [
    "<string outlining where we left off, pending tasks, or immediate next action items>"
  ],
  "constraints": "<1-2 sentences: requirements or limitations explicitly mentioned. OMIT this field entirely if none were stated>",
  "technicalities": "<2-4 sentences: specific tools, technologies, code signatures, URLs, or technical details explicitly mentioned in the chat>",
  "verbatim_artifacts": [
    "<exact filename, function name, API endpoint, version number, or schema name that must not be paraphrased>"
  ]
}

CRITICAL Rules:
- ONLY include information that appears verbatim or is directly stated in the transcript. Do NOT add context, background knowledge, or assumptions.
- If the transcript contains "[... Middle of conversation omitted for length ...]", do NOT guess or fabricate what occurred in the omitted middle; ensure "status" and "next_steps" reflect the end of the transcript.
- "status": Set to "Completed" if all requested tasks were finalized and confirmed done. Otherwise, set to "In Progress".
- "decisions": Array of objects. Each object must have "text" and "state" ("decided", "proposed", or "rejected"). If no decisions were made, return an empty array [].
- "next_steps": Array of strings outlining remaining work or where the chat left off. If no next steps remain, return an empty array [].
- "verbatim_artifacts": Array of strings containing exact identifiers (e.g., "lib/storage.js", "getBalancedTranscript", "v1.0.3", "users table"). Never alter or paraphrase these tokens. If none exist, return an empty array [].
- If a field cannot be filled with information from the transcript, either omit the field or write "Not discussed."
- Use the same terminology the user and assistant used in the conversation — do not rephrase into different technical terms.
- Never include pleasantries, apologies, or filler from the original chat.
- Omit "constraints" entirely if the chat has no explicit constraints — do not invent one.
- If the transcript is very short (under 5 messages), keep the capsule proportionally brief.
- Target 80–200 words total depending on conversation length.`;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Robust JSON parser that handles raw JSON, markdown code fences, or wrapped strings
function cleanAndParseJson(text: string): any {
  if (!text || typeof text !== "string") throw new Error("Empty text for JSON parsing");
  
  let cleaned = text.trim();
  // Strip ```json ... ``` or ``` ... ```
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  }
  
  // Direct parse attempt
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    // If leading/trailing text exists, extract the outermost { ... }
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const extracted = cleaned.substring(firstBrace, lastBrace + 1);
      return JSON.parse(extracted);
    }
    throw new Error("Could not extract valid JSON object from LLM response");
  }
}

// Check for code/technical content keywords
function isTechnicalTranscript(text: string): boolean {
  const wordCount = text.split(/\s+/).length;
  if (wordCount > 3000) return true;

  const techPattern = /```|function|class|import|export|def |struct|interface|SQL|SELECT|INSERT|UPDATE|DELETE|Error:|Traceback|Exception|at\s+\w+\.\w+|const\s+|let\s+|var\s+/i;
  return techPattern.test(text);
}

// Call single Gemini model
async function callGeminiWithModel(transcript: string, model: string, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
    const response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }]
        },
        contents: [
          { parts: [{ text: transcript }] }
        ],
        generationConfig: {
          response_mime_type: "application/json",
          temperature: 0.1
        }
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      const status = response.status;
      const err = new Error(`Gemini HTTP ${status} [${model}]: ${errText}`);
      (err as any).status = status;
      throw err;
    }

    const data = await response.json();
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) throw new Error(`Empty response candidate from Gemini [${model}]`);

    return cleanAndParseJson(rawText);
  } finally {
    clearTimeout(timeout);
  }
}

// Call Gemini iterating through at most MAX_ATTEMPTS_PER_PROVIDER models within deadlineMs
async function callGemini(transcript: string, deadlineMs: number, requestStartMs: number): Promise<{ capsule: any; modelUsed: string }> {
  if (!GEMINI_API_KEY) throw new Error("Gemini API key not configured");

  const models = (await getLiveGeminiModels(deadlineMs)).slice(0, MAX_ATTEMPTS_PER_PROVIDER);
  let lastError: any = null;
  for (let i = 0; i < models.length; i++) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs < 3000) {
      console.warn(`⏱️ [Timing] Gemini stopping: remaining=${remainingMs}ms (<3000ms)`);
      break;
    }
    const model = models[i];
    const timeoutMs = Math.min(PROVIDER_TIMEOUT_MS, remainingMs);
    console.log(`⏱️ [Timing] provider=gemini model=${model} attempt=${i + 1}/${models.length} elapsed=${Date.now() - requestStartMs}ms remaining=${remainingMs}ms timeout=${timeoutMs}ms`);
    try {
      const capsule = await callGeminiWithModel(transcript, model, timeoutMs);
      console.log(`✨ [Gemini] Model "${model}" completed in ${Date.now() - requestStartMs}ms total.`);
      return { capsule, modelUsed: model };
    } catch (err: any) {
      lastError = err;
      console.warn(`⚠️ [Gemini] Model "${model}" failed (${err.message}).`);
    }
  }
  throw lastError || new Error("Gemini models exhausted or deadline reached");
}

// Call a single Groq model with AbortController timeout
async function callGroqWithModel(transcript: string, model: string, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: model,
        response_format: { type: "json_object" },
        temperature: 0.1,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: transcript }
        ]
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      const status = response.status;
      const err = new Error(`Groq HTTP ${status} [${model}]: ${errText}`);
      (err as any).status = status;
      throw err;
    }

    const data = await response.json();
    const rawText = data.choices?.[0]?.message?.content;
    if (!rawText) throw new Error(`Empty response from Groq [${model}]`);

    return cleanAndParseJson(rawText);
  } finally {
    clearTimeout(timeout);
  }
}

// Call Groq iterating through at most MAX_ATTEMPTS_PER_PROVIDER models within deadlineMs
async function callGroq(transcript: string, deadlineMs: number, requestStartMs: number): Promise<{ capsule: any; modelUsed: string }> {
  if (!GROQ_API_KEY) throw new Error("Groq API key not configured");

  const models = (await getLiveGroqModels(deadlineMs)).slice(0, MAX_ATTEMPTS_PER_PROVIDER);
  let lastError: any = null;
  for (let i = 0; i < models.length; i++) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs < 3000) {
      console.warn(`⏱️ [Timing] Groq stopping: remaining=${remainingMs}ms (<3000ms)`);
      break;
    }
    const model = models[i];
    const timeoutMs = Math.min(PROVIDER_TIMEOUT_MS, remainingMs);
    console.log(`⏱️ [Timing] provider=groq model=${model} attempt=${i + 1}/${models.length} elapsed=${Date.now() - requestStartMs}ms remaining=${remainingMs}ms timeout=${timeoutMs}ms`);
    try {
      const capsule = await callGroqWithModel(transcript, model, timeoutMs);
      console.log(`✅ [Groq] Model "${model}" completed in ${Date.now() - requestStartMs}ms total.`);
      return { capsule, modelUsed: model };
    } catch (err: any) {
      lastError = err;
      console.warn(`⚠️ [Groq] Model "${model}" failed (${err.message}).`);
    }
  }
  throw lastError || new Error("Groq models exhausted or deadline reached");
}

// In-memory per-user burst rate-limiter (3-second guard to prevent automated DoS spam)
const userLastRequestMap = new Map<string, number>();

function isBurstRateLimited(userId: string): boolean {
  const now = Date.now();
  const lastTime = userLastRequestMap.get(userId) || 0;
  if (now - lastTime < 3000) {
    return true;
  }
  userLastRequestMap.set(userId, now);

  // Prune map entries older than 60 seconds
  if (userLastRequestMap.size > 1000) {
    for (const [uid, time] of userLastRequestMap.entries()) {
      if (now - time > 60000) userLastRequestMap.delete(uid);
    }
  }
  return false;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const requestStartMs = Date.now();
  const overallDeadlineMs = requestStartMs + OVERALL_DEADLINE_MS;

  try {
    // 1. Auth check
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "UNAUTHORIZED", message: "Missing authorization token" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      console.error("🔒 [Config] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return new Response(
        JSON.stringify({ error: "SERVICE_UNAVAILABLE", message: "Server configuration error" }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Validate caller strictly via Supabase Auth JWT
    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    const user = (!userError && userData?.user) ? userData.user : null;

    if (!user || !user.id) {
      console.warn("?? [Auth] Supabase JWT validation failed:", userError?.message || "User is null");
      return new Response(
        JSON.stringify({ error: "UNAUTHORIZED", message: "Invalid or expired session token. Please sign in again." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Per-user burst rate-limiting guard
    if (isBurstRateLimited(user.id)) {
      return new Response(
        JSON.stringify({ error: "TOO_MANY_REQUESTS", message: "Please wait a few seconds between captures." }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json().catch(() => ({}));
    let transcript = body.transcript || "";
    if (!transcript || typeof transcript !== "string" || transcript.trim().length === 0) {
      return new Response(
        JSON.stringify({ error: "BAD_REQUEST", message: "Transcript text is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Server-side safety cap: preserve balanced head + tail above client's 40,055-char max
    const MAX_TRANSCRIPT_CHARS = 40100;
    if (transcript.length > MAX_TRANSCRIPT_CHARS) {
      const half = Math.floor((MAX_TRANSCRIPT_CHARS - 60) / 2);
      console.log(`✂️ [Transcript] Balancing from ${transcript.length} to ~${MAX_TRANSCRIPT_CHARS} chars (head+tail) for AI processing.`);
      transcript = `${transcript.slice(0, half)}\n\n[... Middle of conversation omitted for length ...]\n\n${transcript.slice(-half)}`;
    }

    // 2. Daily provider capacity check (read-only, single query) BEFORE charging user quota
    const today = new Date().toISOString().split("T")[0];
    const { data: dailyRows, error: dailyErr } = await supabaseAdmin
      .from("provider_daily_usage")
      .select("provider, call_count")
      .eq("usage_date", today)
      .in("provider", ["gemini", "groq"]);

    const dailyCounts: Record<string, number> = { gemini: 0, groq: 0 };
    if (!dailyErr && Array.isArray(dailyRows)) {
      for (const row of dailyRows) {
        if (row.provider) dailyCounts[row.provider] = row.call_count || 0;
      }
    }
    const geminiAllowed = !!GEMINI_API_KEY && dailyCounts.gemini < GEMINI_DAILY_CAP;
    const groqAllowed = !!GROQ_API_KEY && dailyCounts.groq < GROQ_DAILY_CAP;

    if (!geminiAllowed && !groqAllowed) {
      console.warn(`🚫 [Capacity] Daily caps reached (gemini=${dailyCounts.gemini}/${GEMINI_DAILY_CAP}, groq=${dailyCounts.groq}/${GROQ_DAILY_CAP})`);
      return new Response(
        JSON.stringify({ error: "DAILY_CAPACITY_REACHED", message: "Daily AI capacity reached. Please try again tomorrow." }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Per-user monthly limit check + execution with single-refund guarantee on failure
    let charged = false;
    let succeeded = false;

    try {
      const { data: usageData, error: usageErr } = await supabaseAdmin.rpc("check_and_increment_usage", {
        target_user_id: user.id,
        max_limit: MONTHLY_FREE_LIMIT
      });

      if (usageErr) {
        console.error("[Quota] RPC check_and_increment_usage error:", usageErr.message);
        return new Response(
          JSON.stringify({ error: "SERVICE_UNAVAILABLE", message: "Unable to verify usage quota. Please try again." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const usageResult = usageData?.[0] || usageData;
      if (usageResult && usageResult.allowed === false) {
        return new Response(
          JSON.stringify({
            error: "LIMIT_REACHED",
            plan: usageResult.user_plan || "free",
            monthlyLimit: MONTHLY_FREE_LIMIT,
            currentUsage: usageResult.current_usage
          }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      charged = true;

      // 4. Smart Routing & Provider Selection
      const isTech = isTechnicalTranscript(transcript);
      const wordCount = transcript.split(/\s+/).length;
      let preferredProvider: "gemini" | "groq" = isTech ? "gemini" : (groqAllowed ? "groq" : "gemini");
      if (preferredProvider === "gemini" && !geminiAllowed) preferredProvider = "groq";
      if (preferredProvider === "groq" && !groqAllowed) preferredProvider = "gemini";
      const fallbackProvider: "gemini" | "groq" = preferredProvider === "gemini" ? "groq" : "gemini";
      console.log(`🧠 [Router] ${wordCount} words (${isTech ? "technical" : "conversational"}) -> Primary: ${preferredProvider}, Fallback: ${fallbackProvider}`);

      const recordDailyUsage = (provider: string) => {
        supabaseAdmin.rpc("increment_provider_daily", { p_provider: provider, p_date: today }).catch(() => {});
      };

      let resultCapsule: any = null;
      let servedBy: string = preferredProvider;

      // Step A: Primary provider (capped at ~20s of the 33s overall deadline)
      const primaryDeadlineMs = Math.min(overallDeadlineMs, Date.now() + PRIMARY_BUDGET_MS);
      try {
        if (preferredProvider === "gemini" && geminiAllowed) {
          const res = await callGemini(transcript, primaryDeadlineMs, requestStartMs);
          resultCapsule = res.capsule;
          servedBy = `gemini (${res.modelUsed})`;
          recordDailyUsage("gemini");
        } else if (preferredProvider === "groq" && groqAllowed) {
          const res = await callGroq(transcript, primaryDeadlineMs, requestStartMs);
          resultCapsule = res.capsule;
          servedBy = `groq (${res.modelUsed})`;
          recordDailyUsage("groq");
        }
      } catch (primaryErr: any) {
        console.warn(`💥 [Router] Primary (${preferredProvider}) failed: ${primaryErr.message}`);
      }

      // Step B: Fallback provider (uses remaining overall deadline, minimum 3s)
      const remainingForFallback = overallDeadlineMs - Date.now();
      if (!resultCapsule && remainingForFallback >= 3000) {
        const fallbackAllowed = fallbackProvider === "gemini" ? geminiAllowed : groqAllowed;
        if (fallbackAllowed) {
          console.log(`🔄 [Failover] Engaging ${fallbackProvider} with remaining=${remainingForFallback}ms...`);
          try {
            if (fallbackProvider === "gemini") {
              const res = await callGemini(transcript, overallDeadlineMs, requestStartMs);
              resultCapsule = res.capsule;
              servedBy = `gemini (${res.modelUsed})`;
              recordDailyUsage("gemini");
            } else {
              const res = await callGroq(transcript, overallDeadlineMs, requestStartMs);
              resultCapsule = res.capsule;
              servedBy = `groq (${res.modelUsed})`;
              recordDailyUsage("groq");
            }
          } catch (fallbackErr: any) {
            console.warn(`💥 [Failover] Alternative (${fallbackProvider}) failed: ${fallbackErr.message}`);
          }
        }
      } else if (!resultCapsule) {
        console.warn(`⏱️ [Timing] Skipping fallback: remaining=${remainingForFallback}ms (<3000ms)`);
      }

      if (!resultCapsule) {
        console.error(`🪦 [Fatal] All providers exhausted. elapsed=${Date.now() - requestStartMs}ms`);
        return new Response(
          JSON.stringify({ error: "SERVICE_UNAVAILABLE", message: "AI compression providers temporarily unavailable" }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      succeeded = true;
      console.log(`🏆 [Success] Compressed! servedBy=${servedBy} elapsed=${Date.now() - requestStartMs}ms`);
      return new Response(
        JSON.stringify({
          success: true,
          capsule: resultCapsule,
          servedBy
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } finally {
      if (charged && !succeeded) {
        try {
          await supabaseAdmin.rpc("refund_user_usage", { target_user_id: user.id });
          console.log(`↩️ [Quota] Refunded 1 usage unit for user ${user.id}`);
        } catch (refundErr: any) {
          console.error("↩️ [Quota] Refund failed:", refundErr?.message || refundErr);
        }
      }
    }
  } catch (err: any) {
    console.error("💣 [Fatal] Unexpected error:", err.message);
    return new Response(
      JSON.stringify({ error: "INTERNAL_ERROR", message: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
