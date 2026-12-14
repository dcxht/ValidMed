import pediatrics from "./step2/pediatrics";
import medicine from "./step2/medicine";
import surgery from "./step2/surgery";
import obgyn from "./step2/obgyn";
import neurology from "./step2/neurology";
import psychiatry from "./step2/psychiatry";
import familyMedicine from "./step2/familyMedicine";
import fmFast from "./fast/familyMedicine";
import psychFast from "./fast/psychiatry";
import neuroFast from "./fast/neurology";
// Step 1 static banks archived in tag step1-archive-2026-10-14.
export const BANKS = {
  s2fmfast: { label: "Family Medicine Fast Bullets", questions: fmFast, fast: true, coverage: "Fast bullet-point review condensed from the audited Family Medicine bank (2026-12-13)." },
  s2psyfast: { label: "Psychiatry Clinical Q&A", questions: psychFast, fast: true, coverage: "HY Psych, clinical Q&A on pages 36–53." },
  s2neurofast: { label: "HY Neuro: Original bullet points", questions: neuroFast, fast: true, coverage: "Original HY Neuro bullet points on pages 57–71." },
  s2fm: { label: "Family Medicine", questions: familyMedicine.filter((q) => !q.duplicateOf), allQuestions: familyMedicine, coverage: "Source conversion and acceptance complete for clinical pages 4-317. Source claims and current notes are distinct; documented verification limits remain." },
  s2psy: { label: "Psychiatry", questions: psychiatry.filter((q) => !q.duplicateOf), allQuestions: psychiatry, coverage: "Source conversion and acceptance complete for clinical pages 3-53. Source claims and current notes are distinct; documented verification limits remain." },
  s2neuro: { label: "Neurology", questions: neurology.filter((q) => !q.duplicateOf), allQuestions: neurology, coverage: "Source conversion and acceptance complete for clinical pages 4-71. Source claims and current notes are distinct; documented verification limits remain." },
  s2peds: { label: "Pediatrics", questions: pediatrics.filter((q) => !q.duplicateOf), allQuestions: pediatrics, coverage: "Partial: first source conversion pp4-87; pp88-203 and full second source-detail, clinical and product acceptance remain." },
  s2med: { label: "Medicine", questions: medicine.filter((q) => !q.duplicateOf), allQuestions: medicine, coverage: "Partial: source conversion in progress; full second source-detail, clinical and product acceptance remain." },
  s2surg: { label: "Surgery", questions: surgery.filter((q) => !q.duplicateOf), allQuestions: surgery, coverage: "Partial: source conversion in progress; full second source-detail, clinical and product acceptance remain." },
  s2obgyn: { label: "OB/GYN", questions: obgyn.filter((q) => !q.duplicateOf), allQuestions: obgyn, coverage: "Partial: source conversion in progress; full second source-detail, clinical and product acceptance remain." },
};
