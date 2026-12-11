"use strict";

const screen = document.querySelector("#screen");
const phaseTitles = { practice: "Practice", "test-a": "Test A", "test-b": "Test B" };
let participant;
let session;
let chatEnabled;
let phase;
let puzzles;
let answers;
let times;
let tabSwitchCount;
let stepStart;
let phaseActive = false;

document.addEventListener("visibilitychange", () => {
  if (phaseActive && document.visibilityState === "hidden") tabSwitchCount += 1;
});

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function show(...nodes) {
  screen.replaceChildren(...nodes);
  const heading = screen.querySelector("h1");
  heading.tabIndex = -1;
  heading.focus();
}

function panel(title) {
  const card = element("div", null, { class: "panel narrow" });
  card.append(element("h1", title));
  return card;
}

function tipSheet() {
  const content = element("div", null, { class: "tip-content" });
  const steps = element("ol");
  steps.append(
    element("li", "Assume the coin is in one box and check whether each statement would be true or false."),
    element("li", "Count how many statements are true. Remember, exactly one statement must be true."),
    element("li", "If two statements contradict each other, exactly one must be true. Therefore, all other statements must be false.")
  );
  content.append(
    element("p", "Four boxes (A, B, C, D) hold one coin in total."),
    element("img", null, {
      src: "img/box-a-coin.png", width: "2172", height: "724",
      alt: "The coin is shown at Box A as an example of a possible location."
    }),
    steps
  );
  return content;
}

async function api(path, body) {
  let response;
  try {
    response = await fetch(window.EXPERIMENT_API.replace(/\/$/, "") + path, {
      credentials: "omit",
      cache: "no-store",
      ...(body ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      } : {})
    });
  } catch {
    throw new Error("Could not reach the study server. Check your connection and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The server could not finish your request. Please try again.");
  return data;
}

function finishStep(key) {
  times[key] = Math.round((performance.now() - stepStart) / 100) / 10;
}

async function loadPhase(newPhase) {
  const card = panel(phaseTitles[newPhase]);
  const status = element("p", "Loading puzzles…", { role: "status" });
  card.append(status);
  show(card);
  try {
    const query = new URLSearchParams({ id: participant, session, phase: newPhase });
    ({ puzzles } = await api("/puzzles?" + query));
  } catch (error) {
    status.textContent = error.message;
    const retry = element("button", "Try again", { class: "primary" });
    retry.addEventListener("click", () => loadPhase(newPhase));
    card.append(retry);
    return;
  }
  phase = newPhase;
  answers = {};
  times = {};
  tabSwitchCount = 0;
  phaseActive = true;
  if (phase !== "practice") {
    showPuzzle(0);
    return;
  }

  const tips = panel("Tip sheet");
  const next = element("button", "Start practice", { class: "primary" });
  tips.append(tipSheet(), next);
  show(tips);
  stepStart = performance.now();
  next.addEventListener("click", () => {
    finishStep("tip-sheet");
    showPuzzle(0);
  });
}

function appendReply(parent, reply) {
  const mathSymbols = {
    rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", Rightarrow: "⇒",
    Leftrightarrow: "⇔", implies: "⇒", neg: "¬", lnot: "¬",
    land: "∧", lor: "∨", times: "×", neq: "≠", leq: "≤", geq: "≥"
  };
  const readable = reply.replace(/\$\$?([^$\n]+)\$\$?|\\\((.*?)\\\)|\\\[(.*?)\\\]/g,
    (match, dollars, inline, block) => (dollars ?? inline ?? block)
      .replace(/\\([A-Za-z]+)/g, (command, name) => mathSymbols[name] ?? command));

  function appendInline(line, text) {
    for (const part of text.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g)) {
      const formatted = part.match(/^(\*\*\*|\*\*|\*|`)(.+)\1$/);
      if (!formatted) {
        line.append(document.createTextNode(part));
        continue;
      }
      const [, marker, content] = formatted;
      const tag = { "***": "strong", "**": "strong", "*": "em", "`": "code" }[marker];
      line.append(element(tag, content));
    }
  }

  let list;
  for (const raw of readable.split(/\r?\n/)) {
    const line = raw.trim();
    const item = line.match(/^(?:([-*+])|(\d+)[.)])\s+(.+)$/);
    if (item) {
      const tag = item[2] ? "ol" : "ul";
      if (list?.localName !== tag) {
        list = element(tag, null, item[2] ? { start: item[2] } : {});
        parent.append(list);
      }
      const entry = element("li");
      appendInline(entry, item[3]);
      list.append(entry);
      continue;
    }
    list = undefined;
    if (!line || /^(?:\*{3,}|-{3,}|_{3,})$/.test(line)) continue;
    const heading = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    const block = element(heading ? "h3" : "p");
    appendInline(block, heading ? heading[1] : line);
    parent.append(block);
  }
}

function chatPanel(puzzle, tipHeading, setChatBusy) {
  const section = element("section", null, { class: "panel", "aria-labelledby": "chat-title" });
  const heading = element("div", null, { class: "chat-heading" });
  const tipButton = element("button", "Go to tip sheet", { type: "button" });
  tipButton.addEventListener("click", () => {
    tipHeading.focus({ preventScroll: true });
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    tipHeading.scrollIntoView({ behavior, block: "start" });
  });
  heading.append(element("h2", "AI Helper", { id: "chat-title" }), tipButton);
  const transcript = element("div", null, { class: "transcript", role: "log", "aria-label": "Conversation" });
  const form = element("form");
  const message = element("textarea", null, { id: "message", rows: "4", maxlength: "500", required: "" });
  const send = element("button", "Send", { type: "submit" });
  const status = element("p", null, { class: "status", role: "status" });
  form.append(element("label", "Message", { for: "message" }), message, send, status);
  section.append(heading, transcript, form);
  const history = [];

  function renderTurn(label, text, isReply = false) {
    const turn = element("div", null, { class: "turn" });
    turn.append(element("strong", label, { class: "speaker" }));
    if (isReply) appendReply(turn, text);
    else turn.append(element("p", text, { class: "student-message" }));
    transcript.append(turn);
    transcript.scrollTop = turn.offsetTop;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = message.value.trim();
    if (!text || send.disabled) return;
    send.disabled = message.readOnly = true;
    setChatBusy(true);
    status.textContent = "Thinking…";
    try {
      const { reply } = await api("/chat", {
        id: participant, session, phase, puzzleId: puzzle.id, history: history.slice(-8), message: text
      });
      renderTurn("You", text);
      renderTurn("AI Helper", reply, true);
      history.push({ role: "user", text }, { role: "model", text: reply });
      status.textContent = "";
      message.value = "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      send.disabled = message.readOnly = false;
      setChatBusy(false);
    }
  });
  return section;
}

function showPuzzle(index) {
  const puzzle = puzzles[index];
  const isPractice = phase === "practice";
  const frame = element("div", null, { class: "split" });
  const card = element("section", null, { class: "panel" });
  const statements = element("ol");
  for (const statement of puzzle.statements) statements.append(element("li", statement));
  const form = element("form");
  const options = element("fieldset");
  const next = element("button", "Next", { type: "submit" });
  const checkAnswer = element("button", "Check answer", { type: "submit" });
  const feedback = element("p", null, { class: "feedback", role: "status" });
  const errorStatus = element("p", null, { class: "status", role: "alert" });
  let checking = false;
  let chatBusy = false;
  const updateButtons = () => { next.disabled = checkAnswer.disabled = checking || chatBusy; };
  options.append(element("legend", "Where is the coin?"));
  for (const box of ["A", "B", "C", "D"]) {
    const label = element("label", null, { class: "choice" });
    label.append(element("input", null, { type: "radio", name: "box", value: box, required: "" }),
      document.createTextNode("Box " + box));
    options.append(label);
  }
  form.append(options);
  if (isPractice) {
    next.hidden = true;
    form.append(checkAnswer, feedback, errorStatus);
  }
  form.append(next);
  card.append(element("h1", phaseTitles[phase] + " · Puzzle " + (index + 1) + " of " + puzzles.length),
    element("p", "One box holds a coin. Exactly one statement is true."), statements, form);
  if (isPractice) {
    const tips = element("aside", null, { class: "panel", "aria-label": "Tip sheet" });
    const tipHeading = element("h2", "Tip sheet", { tabindex: "-1" });
    tips.append(tipHeading, tipSheet());
    if (chatEnabled) {
      frame.classList.add("split-with-chat");
      frame.append(card, chatPanel(puzzle, tipHeading, busy => {
        chatBusy = busy;
        updateButtons();
      }), tips);
    } else {
      frame.append(card, tips);
    }
  } else {
    const restriction = element("aside", null, { class: "panel" });
    restriction.append(element("p", "No AI, notes, or tip sheet during this test."));
    frame.append(card, restriction);
  }
  show(frame);
  stepStart = performance.now();

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (next.disabled) return;
    const timingKey = "puzzle:" + puzzle.id;
    if (isPractice && !Object.hasOwn(answers, puzzle.id)) {
      const answer = new FormData(form).get("box");
      if (!answer) return;
      finishStep(timingKey);
      checking = options.disabled = true;
      updateButtons();
      feedback.textContent = "Checking…";
      errorStatus.textContent = "";
      try {
        const result = await api("/check", { id: participant, puzzleId: puzzle.id, answer });
        if (typeof result.correct !== "boolean") throw new Error("Could not check your answer. Please try again.");
        answers[puzzle.id] = answer;
        feedback.textContent = result.correct ? "Correct" : "Not correct";
        checkAnswer.hidden = true;
        next.hidden = false;
      } catch (error) {
        feedback.textContent = "";
        errorStatus.textContent = error.message;
        options.disabled = false;
      } finally {
        checking = false;
        updateButtons();
        if (!next.hidden) next.focus();
      }
      return;
    }
    if (!isPractice) {
      answers[puzzle.id] = new FormData(form).get("box");
      finishStep(timingKey);
    }
    if (index + 1 < puzzles.length) showPuzzle(index + 1);
    else if (isPractice) savePhase(null);
    else showEstimate();
  });
}

function showEstimate() {
  const card = panel("How many of the puzzles do you think you got right?");
  const form = element("form");
  const score = element("select", null, { id: "estimate", required: "" });
  score.append(element("option", "Choose a number", { value: "" }));
  for (let n = 0; n <= puzzles.length; n += 1) score.append(element("option", String(n), { value: n }));
  form.append(element("label", "Estimated number correct", { for: "estimate" }), score,
    element("button", "Submit", { type: "submit" }));
  card.append(form);
  show(card);
  stepStart = performance.now();
  form.addEventListener("submit", event => {
    event.preventDefault();
    finishStep("estimate");
    savePhase(Number(score.value));
  });
}

async function savePhase(estimatedScore) {
  phaseActive = false;
  const card = panel("Saving your responses");
  const status = element("p", "Please wait…", { role: "status" });
  card.append(status);
  show(card);
  try {
    const result = await api("/submit", { id: participant, session, phase, answers, estimatedScore,
      secondsSpent: times, tabSwitchCount });
    if (result.ok !== true) throw new Error("Your responses could not be saved. Please try again.");
  } catch (error) {
    status.textContent = error.message;
    const retry = element("button", "Try again", { class: "primary" });
    retry.addEventListener("click", () => savePhase(estimatedScore));
    card.append(retry);
    return;
  }
  if (phase === "practice") loadPhase("test-a");
  else {
    const thanks = panel("Thank you for participating");
    thanks.append(element("p", "Your responses have been recorded. You may close this page."));
    show(thanks);
  }
}

screen.append(document.querySelector("#consent").content.cloneNode(true));
const entry = document.querySelector("#entry");
entry.addEventListener("submit", async event => {
  event.preventDefault();
  const id = document.querySelector("#participant").value.trim();
  const chosenSession = Number(document.querySelector("#session").value);
  const button = entry.querySelector("button");
  const status = entry.querySelector(".status");
  if (button.disabled) return;
  button.disabled = true;
  status.textContent = "Checking participant ID…";
  try {
    const config = await api("/config?" + new URLSearchParams({ id }));
    if (!config.valid) throw new Error("That participant ID was not recognized. Check it and try again.");
    participant = id;
    session = chosenSession;
    chatEnabled = config.chatEnabled;
    loadPhase(session === 1 ? "practice" : "test-b");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
