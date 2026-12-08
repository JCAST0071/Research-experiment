"use strict";

const screen = document.querySelector("#screen");
const tip = "Four boxes (A, B, C, D) hold one coin in total. Exactly one of the four statements is true. To solve it: (1) Pretend the coin is in one box and check whether each statement would be true or false. (2) Count the true statements. (3) Keep the box only if exactly one statement is true. (4) If two statements contradict each other, exactly one of them is true, so the other statements must be false.";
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
  const visual = element("figure", null, { class: "tip-visual" });
  visual.append(element("figcaption", "Example checks for two candidate boxes"));
  for (const [label, checks, result] of [
    ["First candidate", [true, false, false, false], "1 true → Keep this box"],
    ["Second candidate", [true, false, true, false], "2 true → Rule out this box"]
  ]) {
    const example = element("div", null, { class: "tip-example" });
    const statements = element("dl", null, { class: "tip-checks" });
    checks.forEach((isTrue, index) => {
      const check = element("div", null, { class: isTrue ? "true-check" : "false-check" });
      check.append(element("dt", String(index + 1), { "aria-label": "Statement " + (index + 1) }),
        element("dd", isTrue ? "True" : "False"));
      statements.append(check);
    });
    example.append(element("strong", label), statements, element("p", result));
    visual.append(example);
  }
  const content = element("div");
  content.append(element("p", tip), visual);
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

function chatPanel(puzzle, next) {
  const section = element("section", null, { id: "chat-panel", role: "tabpanel", "aria-labelledby": "chat-tab" });
  const transcript = element("div", null, { class: "transcript", role: "log", "aria-label": "Conversation" });
  const form = element("form");
  const message = element("textarea", null, { id: "message", rows: "4", maxlength: "500", required: "" });
  const send = element("button", "Send", { type: "submit" });
  const status = element("p", null, { class: "status", role: "status" });
  form.append(element("label", "Message", { for: "message" }), message, send, status);
  section.append(transcript, form);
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
    next.disabled = send.disabled = message.readOnly = true;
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
      next.disabled = send.disabled = message.readOnly = false;
    }
  });
  return section;
}

function sidebar(puzzle, next) {
  const aside = element("aside", null, { class: "panel", "aria-label": "Puzzle resources" });
  if (phase !== "practice") {
    aside.append(element("p", "No AI, notes, or tip sheet during this test."));
    return aside;
  }
  if (!chatEnabled) {
    aside.append(element("h2", "Tip sheet"), tipSheet());
    return aside;
  }

  const tabs = element("div", null, { class: "tabs", role: "tablist", "aria-label": "Practice resources" });
  const tips = element("div", null, { id: "tip-panel", role: "tabpanel", "aria-labelledby": "tip-tab", tabindex: "0" });
  tips.append(tipSheet());
  const helper = chatPanel(puzzle, next);
  const panels = [tips, helper];
  const buttons = ["Tip sheet", "AI Helper"].map((label, index) =>
    element("button", label, {
      type: "button", role: "tab", id: index ? "chat-tab" : "tip-tab", "aria-controls": panels[index].id
    })
  );

  function select(index, focus = false) {
    buttons.forEach((button, i) => {
      button.setAttribute("aria-selected", index === i);
      button.tabIndex = index === i ? 0 : -1;
      panels[i].hidden = index !== i;
    });
    if (focus) buttons[index].focus();
  }

  buttons.forEach((button, index) => {
    button.addEventListener("click", () => select(index));
    button.addEventListener("keydown", event => {
      const destination = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 }[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      select(destination, true);
    });
  });
  tabs.append(...buttons);
  aside.append(tabs, ...panels);
  select(0);
  return aside;
}

function showPuzzle(index) {
  const puzzle = puzzles[index];
  const frame = element("div", null, { class: "split" });
  const card = element("section", null, { class: "panel" });
  const statements = element("ol");
  for (const statement of puzzle.statements) statements.append(element("li", statement));
  const form = element("form");
  const options = element("fieldset");
  const next = element("button", "Next", { type: "submit" });
  options.append(element("legend", "Where is the coin?"));
  for (const box of ["A", "B", "C", "D"]) {
    const label = element("label", null, { class: "choice" });
    label.append(element("input", null, { type: "radio", name: "box", value: box, required: "" }),
      document.createTextNode("Box " + box));
    options.append(label);
  }
  form.append(options, next);
  card.append(element("h1", phaseTitles[phase] + " · Puzzle " + (index + 1) + " of " + puzzles.length),
    element("p", "One box holds a coin. Exactly one statement is true."), statements, form);
  frame.append(card, sidebar(puzzle, next));
  show(frame);
  stepStart = performance.now();

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (next.disabled) return;
    answers[puzzle.id] = new FormData(form).get("box");
    finishStep("puzzle:" + puzzle.id);
    if (index + 1 < puzzles.length) showPuzzle(index + 1);
    else if (phase === "practice") savePhase(null);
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
