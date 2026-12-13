// Texts of the public quiz that are not part of the quiz document: default buttons, contact
// fields, screen-reader labels and validation messages. They follow the quiz language, so a
// translated quiz has no leftover text in another language.
import { isStoreLanguage, storeLocale } from './languages.js';
import { formatLandingText } from './purchase-notices.js';
import { ENGLISH, byLanguage } from './locales/index.js';

// Answer errors are raised in English by shared/quiz.js, on the browser and on the server;
// each language lists its own in the same order (quiz.errors in shared/locales) and maps them.
const ERRORS = ENGLISH.quiz.errors;
// `locale` formats the numbers a buyer reads; it is the one of the language (shared/languages.js).
export const QUIZ_COPY = byLanguage(({ quiz }, code) => ({
  locale: storeLocale(code), ...quiz,
  errors: quiz === ENGLISH.quiz ? {} : Object.fromEntries(ERRORS.map((message, index) => [message, quiz.errors[index]])),
}));

// The language written in the quiz (set when it is translated, or picked in its design) wins;
// a quiz without one follows the store. English covers stores saved before languages existed.
export const quizLanguage = (quiz, storeLanguage) => [quiz?.identity?.language, storeLanguage].find(isStoreLanguage) ?? 'en';
export const quizCopy = (quiz, storeLanguage) => QUIZ_COPY[quizLanguage(quiz, storeLanguage)] ?? QUIZ_COPY.en;
export const quizText = (copy, key, values = {}) => formatLandingText(copy[key], values);
export const quizError = (copy, message) => copy.errors[message] ?? message;
