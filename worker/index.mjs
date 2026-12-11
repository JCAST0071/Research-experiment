const phases = { 1: ["practice", "test-a"], 2: ["test-b"] };
const box = /^[A-D]$/;
const chatLimit = 20;
const hints = {
  tried: "What have you tried so far?",
  choose: "Pick one possible box. Which statements would be true if the coin were there?",
  count: "Count the true statements for the box you picked. How many did you get?",
  contradict: "Look for two statements that cannot both be true and cannot both be false.",
  remaining: "If two statements already account for the one true statement, what must be true of your checks on the other two?",
  recheck: "Try checking each statement against your chosen box again, especially any statement that says ‘not’ or ‘or’.",
  stay: "Let's stay with this puzzle. Which statement are you finding hardest to check?"
};

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireInput(condition, message = "Check the information you entered and try again.") {
  if (!condition) throw new RequestError(400, message);
}

function readJsonBinding(value) {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function groupFor(env, id) {
  const groups = readJsonBinding(env.GROUPS_JSON);
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
      !Object.hasOwn(groups, id)) return null;
  const group = groups[id];
  if (!["none", "answer", "hint"].includes(group)) throw new Error("Invalid group configuration");
  return group;
}

function puzzleList(env, session, phase) {
  requireInput(Number.isInteger(session) && phases[session]?.includes(phase), "That phase is unavailable for this session.");
  let bank;
  try {
    bank = readJsonBinding(env.PUZZLES_JSON);
  } catch {
    throw new RequestError(503, "The puzzle list could not be read. Please contact the study organizer.");
  }
  if (bank == null) {
    throw new RequestError(503, "The puzzle list is missing. Please contact the study organizer.");
  }
  if (!Array.isArray(bank) || bank.some(puzzle => !puzzle || typeof puzzle !== "object")) {
    throw new RequestError(503, "The puzzle list format is invalid. Please contact the study organizer.");
  }
  const list = bank.filter(puzzle => puzzle.phase === phase);
  if (!list.length || new Set(bank.map(puzzle => puzzle.id)).size !== bank.length ||
      list.some(puzzle => typeof puzzle.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(puzzle.id) ||
        typeof puzzle.answer !== "string" || !box.test(puzzle.answer) ||
        !Array.isArray(puzzle.statements) || puzzle.statements.length !== 4 ||
        puzzle.statements.some(statement => typeof statement !== "string" || !statement.trim()) ||
        (phase === "practice" && (typeof puzzle.solution !== "string" || !puzzle.solution.trim())))) {
    throw new RequestError(503, "The puzzles for this phase are unavailable. Please contact the study organizer.");
  }
  return list;
}

async function save(env, type, records) {
  if (!env.SHEET_TOKEN || !env.SHEET_URL) {
    throw new RequestError(503, "The study's Sheet connection is missing a setting. Please contact the study organizer.");
  }
  let response;
  try {
    response = await fetch(env.SHEET_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: env.SHEET_TOKEN, type, records }),
      signal: AbortSignal.timeout(18000)
    });
  } catch {
    throw new RequestError(503, "The study could not reach the Sheet service. Please try again.");
  }
  const result = response.ok ? await response.json().catch(() => null) : null;
  if (!result || typeof result.ok !== "boolean") {
    throw new RequestError(503, "The Sheet web app did not return a save result. Please contact the study organizer.");
  }
  if (result.ok) return;
  if (result.code === "authorization") {
    throw new RequestError(503, "The Sheet web app rejected the study credentials. Please contact the study organizer.");
  }
  throw new RequestError(503, "The Sheet web app could not save the response. Please contact the study organizer.");
}

async function submit(env, body, puzzles) {
  const { id, session, phase, answers, estimatedScore, secondsSpent, tabSwitchCount } = body;
  requireInput(Number.isSafeInteger(tabSwitchCount) && tabSwitchCount >= 0);
  const stepIds = puzzles.map(puzzle => "puzzle:" + puzzle.id);
  if (phase === "practice") {
    stepIds.push("tip-sheet");
    requireInput(estimatedScore === null);
  } else {
    stepIds.push("estimate");
    requireInput(Number.isInteger(estimatedScore) && estimatedScore >= 0 && estimatedScore <= puzzles.length);
  }
  requireInput(secondsSpent && Object.keys(secondsSpent).length === stepIds.length &&
    stepIds.every(step => Object.hasOwn(secondsSpent, step) &&
      Number.isFinite(secondsSpent[step]) && secondsSpent[step] >= 0));
  requireInput(answers && Object.keys(answers).length === puzzles.length &&
    puzzles.every(({ id }) => Object.hasOwn(answers, id) && typeof answers[id] === "string" && box.test(answers[id])));
  let scoredAnswers = answers;
  if (phase === "practice") {
    const entries = await Promise.all(puzzles.map(async puzzle => {
      const response = await env.CHAT_LIMITER.getByName(id + ":" + puzzle.id)
        .fetch("https://study.internal/check");
      if (!response.ok) throw new Error("Could not read the first attempt");
      const { answer } = await response.json();
      return [puzzle.id, answer ?? answers[puzzle.id]];
    }));
    scoredAnswers = Object.fromEntries(entries);
  }
  const correct = Object.fromEntries(puzzles.map(puzzle => [puzzle.id, scoredAnswers[puzzle.id] === puzzle.answer]));
  const score = Object.values(correct).filter(Boolean).length;
  await save(env, "results", [{ participantId: id, session, phase, answers: scoredAnswers, correct,
    score, estimatedScore, secondsSpent, tabSwitchCount }]);
  return { ok: true };
}

async function geminiReply(env, group, puzzle, history, message) {
  if (!env.GEMINI_API_KEY?.trim()) {
    throw new RequestError(503, "The helper is missing its Gemini API key. Please tell the study organizer.");
  }
  let prompt;
  try {
    prompt = readJsonBinding(env.AI_INSTRUCTIONS_JSON)?.[group];
  } catch {
    throw new RequestError(503, "The helper instructions could not be read. Please tell the study organizer.");
  }
  if (typeof prompt !== "string" || !prompt.includes("[puzzle text]") ||
      (group === "hint" && (!prompt.includes("[X]") || !prompt.includes("[solution]")))) {
    throw new RequestError(503, "The helper instructions are incomplete. Please tell the study organizer.");
  }
  const puzzleText = [
    "One box holds a coin. Exactly one statement is true.",
    ...puzzle.statements.map((statement, i) => (i + 1) + ". " + statement)
  ].join("\n");
  let instructions = prompt.replace("[puzzle text]", () => puzzleText);
  const generationConfig = { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: "LOW" } };
  if (group === "hint") {
    instructions = instructions.replace("[X]", () => puzzle.answer).replace("[solution]", () => puzzle.solution);
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseJsonSchema = { type: "string", enum: Object.values(hints) };
  }
  const model = env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) + ":generateContent";
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY.trim() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [...history, { role: "user", text: message }].map(turn => ({
        role: turn.role, parts: [{ text: turn.text }]
      })),
      generationConfig
    }),
    signal: AbortSignal.timeout(60000)
  };
  let response;
  try {
    response = await fetch(url, options);
    if (response.status === 503) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 500));
      response = await fetch(url, options);
    }
  } catch {
    throw new RequestError(503, "The helper could not reach Gemini in time. You can try again or continue with the puzzle.");
  }
  if (response.status === 429) {
    throw new RequestError(429, "Gemini is limiting requests for this study (429). Wait a moment and try again, or continue with the puzzle.");
  }
  if (response.status >= 500) {
    throw new RequestError(503, "Gemini is temporarily unavailable (" + response.status + "). Try again shortly or continue with the puzzle.");
  }
  if (!response.ok) {
    throw new RequestError(503, "Gemini rejected the helper request (" + response.status + "). Please tell the study organizer.");
  }
  const result = await response.json().catch(() => null);
  const output = result?.candidates?.[0]?.content?.parts
    ?.filter(part => !part.thought).map(part => part.text || "").join("").trim();
  if (!output) throw new RequestError(503, "Gemini returned no reply. Try rephrasing your message or continue with the puzzle.");
  if (group === "answer") {
    const promptPrefix = prompt.split("[puzzle text]")[0].trim().toLowerCase();
    if (output.includes(instructions) || (promptPrefix && output.toLowerCase().includes(promptPrefix))) {
      return "I can help with the puzzle. What would you like to check?";
    }
    return output.slice(0, 4000);
  }
  if (!history.length) return hints.tried;
  const guess = message.match(/^(?:(?:i (?:think|guess)(?: it(?:'s| is))?|(?:my )?answer is|it(?:'s| is))\s+)?(?:box\s+)?([a-d])[.!?]?$/i);
  if (guess) {
    return guess[1].toUpperCase() === puzzle.answer
      ? "That's right. How did you check it?"
      : "That's wrong. Recheck how many statements are true for the box you chose.";
  }
  try {
    const selected = JSON.parse(output);
    return Object.values(hints).includes(selected) ? selected : hints.recheck;
  } catch {
    return hints.recheck;
  }
}

export class PracticeChat {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.busy = false;
  }

  async fetch(request) {
    if (new URL(request.url).pathname === "/check") {
      if (request.method === "GET") {
        const attempt = await this.ctx.storage.get("firstAttempt");
        return Response.json({ answer: attempt?.answer ?? null });
      }
      const { answer, correct } = await request.json();
      const attempt = await this.ctx.storage.transaction(async transaction => {
        const stored = await transaction.get("firstAttempt");
        if (stored) return stored;
        const first = { answer, correct };
        await transaction.put("firstAttempt", first);
        return first;
      });
      if (attempt.answer !== answer) {
        return Response.json({ error: "You already checked a different answer for this puzzle. Select your original answer to continue." }, { status: 409 });
      }
      return Response.json({ correct: attempt.correct });
    }
    if (this.busy) return Response.json({ error: "The helper is still working. Try again shortly." }, { status: 409 });
    this.busy = true;
    try {
      const { id, session, phase, puzzleId, group, puzzle, message } = await request.json();
      const conversation = await this.ctx.storage.get("conversation") || { used: 0, history: [] };
      if (conversation.used >= chatLimit) {
        return Response.json({ error: "You have reached the 20-message limit for this puzzle." }, { status: 429 });
      }
      conversation.used += 1;
      await this.ctx.storage.put("conversation", conversation);
      const reply = await geminiReply(this.env, group, puzzle, conversation.history, message);
      const common = { participantId: id, session, phase, puzzleId };
      await save(this.env, "chat", [
        { ...common, role: "student", text: message },
        { ...common, role: "assistant", text: reply }
      ]);
      conversation.history.push({ role: "user", text: message }, { role: "model", text: reply });
      await this.ctx.storage.put("conversation", conversation);
      return Response.json({ reply });
    } catch (error) {
      if (error instanceof RequestError) return Response.json({ error: error.message }, { status: error.status });
      return Response.json({ error: "The helper could not send a reply. You can try again or continue with the puzzle." }, { status: 503 });
    } finally {
      this.busy = false;
    }
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const headers = { "Cache-Control": "no-store", Vary: "Origin" };
    const json = (body, status = 200) => Response.json(body, { status, headers });
    if (!origin || origin !== env.ALLOWED_ORIGIN) return json({ error: "Origin unavailable." }, 403);
    headers["Access-Control-Allow-Origin"] = origin;
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        ...headers, "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type"
      } });
    }

    try {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/config") {
        const group = groupFor(env, url.searchParams.get("id"));
        return json({ valid: group !== null, chatEnabled: group === "answer" || group === "hint" });
      }
      if (request.method === "GET" && url.pathname === "/puzzles") {
        if (!groupFor(env, url.searchParams.get("id"))) throw new RequestError(403, "Participant ID unavailable.");
        const puzzles = puzzleList(env, Number(url.searchParams.get("session")), url.searchParams.get("phase"));
        return json({ puzzles: puzzles.map(({ id, statements }) => ({ id, statements })) });
      }
      if (request.method !== "POST" || !["/chat", "/submit", "/check"].includes(url.pathname)) {
        return json({ error: "Endpoint unavailable." }, 404);
      }
      requireInput(request.headers.get("Content-Type")?.split(";")[0] === "application/json");
      // Read at most 128 KiB regardless of whether Content-Length was supplied.
      const reader = request.body?.getReader();
      requireInput(reader);
      const decoder = new TextDecoder();
      let raw = "";
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 131072) {
          await reader.cancel();
          throw new RequestError(413, "Request is too large.");
        }
        raw += decoder.decode(value, { stream: true });
      }
      let body;
      try { body = JSON.parse(raw + decoder.decode()); } catch { throw new RequestError(400, "Invalid JSON."); }
      requireInput(body && typeof body === "object" && !Array.isArray(body));
      const { id, session, phase, puzzleId, message } = body;
      const group = groupFor(env, id);
      if (!group) throw new RequestError(403, "Participant ID unavailable.");
      if (url.pathname === "/check") {
        const { answer } = body;
        requireInput(typeof answer === "string" && box.test(answer));
        const puzzle = puzzleList(env, 1, "practice").find(item => item.id === puzzleId);
        if (!puzzle) throw new RequestError(404, "This puzzle cannot be checked.");
        const response = await env.CHAT_LIMITER.getByName(id + ":" + puzzleId)
          .fetch("https://study.internal/check", {
            method: "POST", body: JSON.stringify({ answer, correct: answer === puzzle.answer })
          });
        return json(await response.json(), response.status);
      }
      if (url.pathname === "/chat" && (phase !== "practice" || group === "none")) {
        throw new RequestError(403, "The AI helper is unavailable for this phase.");
      }
      const puzzles = puzzleList(env, session, phase);
      if (url.pathname === "/submit") return json(await submit(env, body, puzzles));
      requireInput(typeof message === "string" && message.trim() && [...message].length <= 500,
        "Enter a message of 1 to 500 characters.");
      const puzzle = puzzles.find(item => item.id === puzzleId);
      requireInput(puzzle, "That practice puzzle is unavailable.");
      // Stored history is authoritative. Browser-supplied history cannot add model turns.
      const object = env.CHAT_LIMITER.getByName(id + ":" + puzzleId);
      const response = await object.fetch("https://chat.internal/", {
        method: "POST", body: JSON.stringify({ id, session, phase, puzzleId, group, puzzle, message: message.trim() })
      });
      return json(await response.json(), response.status);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      return json({ error: "The service could not finish this request. Please try again." }, 503);
    }
  }
};
