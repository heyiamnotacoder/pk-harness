/**
 * Recognising columns that hold Identifiers (D36), from their names and their
 * values. Recognition is deliberately cautious: a false alarm costs the user
 * one decision, a miss could put an Identifier into a Project.
 */

/** What a column's name alone says about it. */
export type HeaderKind = "name" | "free-text" | "birth-date" | "identifier";

const NAME_WORDS = new Set([
  "name",
  "names",
  "initials",
  "surname",
  "firstname",
  "lastname",
  "fullname",
  "patientname",
]);
const FREE_TEXT_WORDS = new Set([
  "comment",
  "comments",
  "note",
  "notes",
  "remark",
  "remarks",
  "description",
  "freetext",
]);
const BIRTH_WORDS = new Set(["dob", "birth", "birthdate", "birthday", "dateofbirth"]);
const IDENTIFIER_WORDS = new Set([
  "mrn",
  "uhid",
  "crn",
  "hospital",
  "hospno",
  "registration",
  "regno",
  "ipno",
  "opno",
  "ipd",
  "opd",
  "phone",
  "telephone",
  "tel",
  "mobile",
  "contact",
  "email",
  "mail",
  "address",
  "aadhaar",
  "aadhar",
  "pan",
  "ssn",
  "nhs",
  "insurance",
  "passport",
  "pincode",
  "pin",
  "zip",
  "zipcode",
  "postcode",
  "city",
  "village",
  // A column named as a date but not written as one may hold encoded dates,
  // such as 20240315 or a spreadsheet's serial day numbers.
  "date",
  "dates",
]);

/** Last words that make a name an identifying number: "IP Number", "CR No", "Patient ID". */
const NUMBER_WORDS = new Set(["id", "no", "num", "nr", "number"]);
/** Run-together names such as "UHIDNo" or "CRNo", which do not split into words. */
const RUN_TOGETHER_NUMBER =
  /^(uhid|mrn|crn|cr|ip|op|ipd|opd|hosp|hospital|reg|pt|patient|case|bed)(id|no|num|nr|number)$/;

/** A column name split into lower-case words: "PatientName" and "patient_name" both give patient, name. */
function words(column: string): string[] {
  return column
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
}

/** What the column's name says it holds, if anything. */
export function headerKind(column: string): HeaderKind | null {
  const split = words(column);
  const joined = split.join("");
  const has = (set: ReadonlySet<string>) => set.has(joined) || split.some((word) => set.has(word));
  if (has(BIRTH_WORDS) || (split.includes("date") && split.includes("birth"))) return "birth-date";
  if (has(NAME_WORDS)) return "name";
  if (has(FREE_TEXT_WORDS) || (split.includes("free") && split.includes("text"))) {
    return "free-text";
  }
  if (
    has(IDENTIFIER_WORDS) ||
    RUN_TOGETHER_NUMBER.test(joined) ||
    (split.length >= 2 && NUMBER_WORDS.has(split.at(-1) ?? ""))
  ) {
    return "identifier";
  }
  return null;
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /^\+?[\d\s().-]+$/;
/** A code with letters and at least four digits, such as MRN0012345 or UHID/2023/00042. */
const HOSPITAL_NUMBER = /^(?=.*[A-Za-z])(?=(?:\D*\d){4})[A-Za-z0-9/._-]+$/;
/** Whole numbers this long are more often phone or hospital numbers than measurements. */
const LONG_DIGITS = /^\d{7,}$/;
/** Outside the standard columns, where no amount or concentration is expected, six digits are enough. */
const LONG_DIGITS_COVARIATE = /^\d{6,}$/;
const PLAIN_NUMBER = /^-?\d*\.?\d+(?:e[+-]?\d+)?$/i;

/** Whether a value is a plain decimal number, such as 12, -0.5 or 1e-3. */
export function isPlainNumber(value: string): boolean {
  return PLAIN_NUMBER.test(value);
}

function digits(text: string): number {
  return text.replace(/\D/g, "").length;
}

/**
 * What the values of a column hold that looks like an Identifier, as words
 * for people. `standard` is true for the standard columns (DV, AMT, ...),
 * whose large numbers are more likely to be measurements.
 */
export function identifierValues(values: readonly string[], standard: boolean): string | null {
  if (values.some((value) => EMAIL.test(value))) return "email addresses";
  if (
    values.some(
      (value) =>
        !PLAIN_NUMBER.test(value) &&
        PHONE.test(value) &&
        /[\s().+-]/.test(value) &&
        digits(value) >= 8,
    )
  ) {
    return "phone numbers";
  }
  if (values.some((value) => !PLAIN_NUMBER.test(value) && HOSPITAL_NUMBER.test(value))) {
    return "hospital or registration numbers";
  }
  const longDigits = standard ? LONG_DIGITS : LONG_DIGITS_COVARIATE;
  if (values.some((value) => longDigits.test(value))) {
    return "long digit sequences such as phone or hospital numbers";
  }
  return null;
}

const WORD = /\p{L}/u;

/** Whether a value is prose: two or more words with letters in them. */
export function isFreeText(value: string): boolean {
  return value.split(/\s+/).filter((word) => WORD.test(word)).length >= 2;
}

/** Whether a value has letters in it. */
export function hasLetters(value: string): boolean {
  return WORD.test(value);
}
