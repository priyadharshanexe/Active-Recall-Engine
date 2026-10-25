"use strict";

const modes = ["flashcard", "quiz", "simplify", "summary"];
const weakAreaOutput = document.getElementById("weakAreaOutput");
let currentQuiz = [];
let quizSubmitted = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(mode, message, isError = false) {
  let status = document.getElementById(`${mode}Status`);
  // An already-running Flask process may still have an older template cached.
  // Missing status markup must never strand the generation button.
  if (!status) {
    status = element("p", "status");
    status.id = `${mode}Status`;
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    document.getElementById(`${mode}Btn`).after(status);
  }
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function resetQuiz() {
  currentQuiz = [];
  quizSubmitted = false;
  weakAreaOutput.replaceChildren(element("p", "", "Complete a quiz to see what to revise."));
}

function renderFlashcards(cards, output) {
  if (!Array.isArray(cards) || !cards.length) throw new Error("No flashcards were returned. Please try again.");
  for (const card of cards) {
    if (typeof card.term !== "string" || typeof card.definition !== "string") throw new Error("Invalid flashcards returned. Please try again.");
    const button = element("button", "flashcard");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    const answer = element("span", "flashcard-definition", card.definition);
    answer.hidden = true;
    button.append(element("span", "flashcard-term", card.term), element("span", "flashcard-hint", "Select to reveal answer"), answer);
    button.addEventListener("click", () => {
      answer.hidden = !answer.hidden;
      button.setAttribute("aria-expanded", String(!answer.hidden));
      button.querySelector(".flashcard-hint").textContent = answer.hidden ? "Select to reveal answer" : "Select to hide answer";
    });
    output.append(button);
  }
}

function renderQuiz(questions, output) {
  if (!Array.isArray(questions) || !questions.length || questions.some(q =>
    typeof q.question !== "string" || !Array.isArray(q.options) || q.options.length !== 4 ||
    q.options.some(opt => typeof opt !== "string") || !Number.isInteger(q.answer_index) ||
    q.answer_index < 0 || q.answer_index > 3 || typeof q.topic !== "string" || typeof q.explanation !== "string"
  )) throw new Error("No valid quiz was returned. Please try again.");
  currentQuiz = questions;
  questions.forEach((q, index) => {
    const card = element("fieldset", "quiz-card");
    card.append(element("legend", "quiz-question", `${index + 1}. ${q.question}`));
    const options = element("div", "quiz-options");
    q.options.forEach((option, optionIndex) => {
      const label = element("label", "quiz-option");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = `q${index}`;
      radio.value = String(optionIndex);
      label.append(radio, element("span", "", option));
      options.append(label);
    });
    card.append(options);
    output.append(card);
  });
  const submit = element("button", "", "Submit Quiz");
  submit.id = "submitQuizBtn";
  submit.type = "button";
  submit.addEventListener("click", submitQuiz);
  output.append(submit);
}

function submitQuiz() {
  if (quizSubmitted || !currentQuiz.length) return;
  const cards = [...document.querySelectorAll("#quizOutput .quiz-card")];
  const unanswered = cards.find(card => !card.querySelector("input:checked"));
  if (unanswered) {
    setStatus("quiz", "Answer every question before submitting.", true);
    unanswered.querySelector("input").focus();
    return;
  }
  quizSubmitted = true;
  let score = 0;
  const weakTopics = new Set();
  cards.forEach((card, index) => {
    const q = currentQuiz[index];
    const correct = Number(card.querySelector("input:checked").value) === q.answer_index;
    if (correct) score += 1;
    else weakTopics.add(q.topic);
    card.classList.add(correct ? "correct" : "wrong");
    card.append(element("p", "answer-feedback", `${correct ? "Correct." : "Incorrect."} Answer: ${q.options[q.answer_index]}. ${q.explanation}`));
    card.querySelectorAll("input").forEach(input => { input.disabled = true; });
  });
  document.getElementById("submitQuizBtn").disabled = true;
  document.getElementById("quizOutput").append(element("p", "quiz-score", `Score: ${score} / ${currentQuiz.length}`));
  weakAreaOutput.replaceChildren();
  if (weakTopics.size) {
    weakAreaOutput.append(element("h3", "", "Focus on these topics:"));
    for (const topic of weakTopics) weakAreaOutput.append(element("p", "weak-item", topic));
  } else {
    weakAreaOutput.append(element("p", "", "All answers correct in this quiz. Try another topic when ready."));
  }
  setStatus("quiz", `Quiz complete. Score: ${score} of ${currentQuiz.length}. Review the explanations below.`);
}

async function generate(mode) {
  const button = document.getElementById(`${mode}Btn`);
  if (button.disabled) return;
  const textArea = document.getElementById(`${mode}Text`);
  const text = textArea.value.trim();
  if (!text || textArea.value.length > 12000) {
    setStatus(mode, !text ? "Enter some study notes first." : "Use at most 12,000 characters of notes.", true);
    textArea.focus();
    return;
  }
  const output = document.getElementById(`${mode}Output`);
  const originalLabel = button.textContent;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  button.disabled = true;
  button.textContent = "Generating...";
  output.replaceChildren();
  output.setAttribute("aria-busy", "true");
  if (mode === "quiz") resetQuiz();
  setStatus(mode, "Generating study material...");
  try {
    const response = await fetch("/generate", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({mode, text}),
      signal: controller.signal,
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error("The server returned an unreadable response. Please try again."); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("The server returned an invalid response. Please try again.");
    if (!response.ok || data.error) throw new Error(typeof data.error === "string" ? data.error : "Generation failed. Please try again.");
    if (mode === "flashcard") renderFlashcards(data.flashcards, output);
    if (mode === "quiz") renderQuiz(data.quiz, output);
    if (mode === "simplify") {
      if (typeof data.simplified_explanation !== "string" || !data.simplified_explanation.trim()) throw new Error("No explanation was returned. Please try again.");
      output.append(element("p", "explanation", data.simplified_explanation));
    }
    if (mode === "summary") {
      if (!Array.isArray(data.summary) || !data.summary.length || data.summary.some(point => typeof point !== "string")) throw new Error("No valid summary was returned. Please try again.");
      for (const point of data.summary) output.append(element("li", "", point));
    }
    setStatus(mode, "Study material ready.");
  } catch (error) {
    output.replaceChildren();
    if (mode === "quiz") resetQuiz();
    const message = error.name === "AbortError" ? "Generation timed out. Please try again."
      : error instanceof TypeError ? "Unable to reach the server. Check your connection and try again."
      : error.message || "Generation failed. Please try again.";
    setStatus(mode, message, true);
  } finally {
    clearTimeout(timer);
    button.textContent = originalLabel;
    button.disabled = false;
    output.setAttribute("aria-busy", "false");
  }
}

modes.forEach(mode => {
  document.getElementById(`${mode}Btn`).addEventListener("click", () => generate(mode));
});

// Re-evaluate on scroll instead of using an intersection threshold that cannot
// be reached when a generated section grows taller than the viewport.
const sections = [...document.querySelectorAll("main > section")];
const sectionName = document.getElementById("current-section");
let scrollPending = false;
function updateSection() {
  if (!sections.length) return;
  const section = sections.reduce((current, candidate) =>
    candidate.getBoundingClientRect().top <= window.innerHeight * 0.35 ? candidate : current, sections[0]);
  sectionName.textContent = section.dataset.title;
  scrollPending = false;
}
window.addEventListener("scroll", () => {
  if (!scrollPending) { scrollPending = true; requestAnimationFrame(updateSection); }
}, {passive: true});
window.addEventListener("resize", updateSection);
updateSection();
