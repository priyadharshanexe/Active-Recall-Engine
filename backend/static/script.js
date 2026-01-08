// ===============================
// ELEMENT REFERENCES
// ===============================
const flashcardOutput = document.getElementById("flashcardOutput");
const quizOutput = document.getElementById("quizOutput");
const simplifyOutput = document.getElementById("simplifyOutput");
const summaryOutput = document.getElementById("summaryOutput");
const weakAreaOutput = document.getElementById("weakAreaOutput");

// ===============================
// GLOBAL QUIZ STATE
// ===============================
let currentQuiz = [];
let weakAreas = [];

// ===============================
// MAIN GENERATE FUNCTION
// ===============================
async function generate(mode) {
  let textArea, output, btn;

  if (mode === "flashcard") {
    textArea = document.getElementById("flashcardText");
    output = flashcardOutput;
    btn = document.getElementById("flashcardBtn");
  } else if (mode === "quiz") {
    textArea = document.getElementById("quizText");
    output = quizOutput;
    btn = document.getElementById("quizBtn");
  } else if (mode === "simplify") {
    textArea = document.getElementById("simplifyText");
    output = simplifyOutput;
    btn = document.getElementById("simplifyBtn");
  } else if (mode === "summary") {
    textArea = document.getElementById("summaryText");
    output = summaryOutput;
    btn = document.getElementById("summaryBtn");
  }

  const text = textArea.value.trim();
  if (!text) return;

  // UI state
  btn.innerText = "Generating...";
  btn.disabled = true;
  output.innerHTML = "";

  try {
    const res = await fetch("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, text })
    });

    const data = await res.json();

    if (data.error) {
      showError(output, data.error);
      return;
    }

    // ===============================
    // FLASHCARDS
    // ===============================
    if (mode === "flashcard") {
      output.innerHTML = data.flashcards
        .map(
          c => `
          <div class="flashcard">
            <div class="flashcard-term">${c.term}</div>
            <div class="flashcard-definition">${c.definition}</div>
          </div>
        `
        )
        .join("");
    }

    // ===============================
    // QUIZ
    // ===============================
    if (mode === "quiz") {
      currentQuiz = data.quiz;
      weakAreas = [];

      output.innerHTML =
        currentQuiz
          .map(
            (q, i) => `
          <div class="quiz-card" data-index="${i}">
            <div class="quiz-question">${q.question}</div>
            <div class="quiz-options">
              ${q.options
                .map(
                  opt => `
                <label class="quiz-option">
                  <input type="radio" name="q${i}" value="${opt}">
                  ${opt}
                </label>
              `
                )
                .join("")}
            </div>
          </div>
        `
          )
          .join("") +
        `<button id="submitQuizBtn" onclick="submitQuiz()">Submit Quiz</button>`;
    }

    // ===============================
    // SIMPLIFY
    // ===============================
    if (mode === "simplify") {
      output.innerHTML = `<div class="flashcard">${data.simplified_explanation}</div>`;
    }

    // ===============================
    // SUMMARY
    // ===============================
    if (mode === "summary") {
      output.innerHTML = data.summary
        .map(p => `<li>${p}</li>`)
        .join("");
    }
  } catch (err) {
    showError(output, "AI failed to respond.");
  } finally {
    btn.innerText = btn.innerText.replace("ing...", "");
    btn.disabled = false;
  }
}

// ===============================
// SUBMIT QUIZ & WEAK AREA LOGIC
// ===============================
function submitQuiz() {
  let score = 0;
  weakAreas = [];

  document.querySelectorAll(".quiz-card").forEach((card, i) => {
    const selected = card.querySelector("input:checked");
    const correct = currentQuiz[i].answer;

    if (selected && selected.value === correct) {
      score++;
      card.classList.add("correct");
    } else {
      card.classList.add("wrong");
      weakAreas.push(currentQuiz[i].topic || currentQuiz[i].question);
    }
  });

  quizOutput.innerHTML += `
    <div class="quiz-score">
      Score: ${score} / ${currentQuiz.length}
    </div>
  `;

  updateWeakAreas();
}

// ===============================
// WEAK AREA RENDERING
// ===============================
function updateWeakAreas() {
  if (weakAreas.length === 0) {
    weakAreaOutput.innerHTML =
      "<p>🎉 No weak areas detected. Great job!</p>";
    return;
  }

  weakAreaOutput.innerHTML = `
    <h3>Focus on these topics:</h3>
    ${weakAreas
      .map(w => `<div class="weak-item">${w}</div>`)
      .join("")}
  `;
}

// ===============================
// FLASHCARD FLIP
// ===============================
document.addEventListener("click", e => {
  const card = e.target.closest(".flashcard");
  if (card) card.classList.toggle("active");
});

// ===============================
// ERROR UI
// ===============================
function showError(el, msg) {
  el.innerHTML = `
    <div class="weak-item" style="color:#b91c1c">
      ⚠ ${msg}
    </div>
  `;
}

// ===============================
// SECTION SCROLL + STATUS TRACKING
// ===============================

const sectionName = document.getElementById("current-section");
const sections = document.querySelectorAll(".fade-section");

const sectionTitles = {
  hero: "Home",
  flashcards: "Flashcards",
  quiz: "Quiz",
  simplify: "Simplify",
  summary: "Summary",
  "weak-area": "Weak Areas"
};

// Scroll to section (cards + nav)
function goToSection(id) {
  const section = document.getElementById(id);
  if (!section) return;

  section.scrollIntoView({
    behavior: "smooth",
    block: "start"
  });
}

// Observe scroll position
const observer = new IntersectionObserver(
  entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const id = entry.target.id;
        sectionName.innerText = sectionTitles[id] || "Home";
      }
    });
  },
  {
    threshold: 0.6
  }
);

sections.forEach(section => observer.observe(section));
