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
import pedsFast from "./fast/pediatrics";
import medFast from "./fast/internalMedicine";
import surgFast from "./fast/surgery";
import obgynFast from "./fast/obgyn";
// Step 1 static banks archived in tag step1-archive-2026-10-14.
export const BANKS = {
  s2fmfast: { label: "FM", questions: fmFast, fast: true, coverage: "HY Family Medicine, Fast FM and Risk Factor bullet points on pages 260–317." },
  s2psyfast: { label: "Psych", questions: psychFast, fast: true, coverage: "HY Psych, clinical Q&A on pages 36–53." },
  s2neurofast: { label: "Neuro", questions: neuroFast, fast: true, coverage: "Original HY Neuro bullet points on pages 57–71." },
  s2pedsfast: { label: "Peds", questions: pedsFast, fast: true, coverage: "HY Pediatrics bullet points on pages 155–203." },
  s2medfast: { label: "IM", questions: medFast, fast: true, coverage: "IM mixed bullet points on pages 375–447." },
  s2surgfast: { label: "Surg", questions: surgFast, fast: true, coverage: "Surg bullet points on pages 266–282." },
  s2obgynfast: { label: "OB/GYN", questions: obgynFast, fast: true, coverage: "OB/GYN bullet points on pages 78–126." },
  s2fm: { label: "Family Medicine", questions: familyMedicine.filter((q) => !q.duplicateOf), allQuestions: familyMedicine, coverage: "Source conversion and acceptance complete for clinical pages 4-317. Source claims and current notes are distinct; documented verification limits remain." },
  s2psy: { label: "Psychiatry", questions: psychiatry.filter((q) => !q.duplicateOf), allQuestions: psychiatry, coverage: "Source conversion and acceptance complete for clinical pages 3-53. Source claims and current notes are distinct; documented verification limits remain." },
  s2neuro: { label: "Neurology", questions: neurology.filter((q) => !q.duplicateOf), allQuestions: neurology, coverage: "Source conversion and acceptance complete for clinical pages 4-71. Source claims and current notes are distinct; documented verification limits remain." },
  s2peds: { label: "Pediatrics", questions: pediatrics.filter((q) => !q.duplicateOf), allQuestions: pediatrics, coverage: "Partial: first source conversion pp4-87; pp88-203 and full second source-detail, clinical and product acceptance remain." },
  s2med: { label: "Medicine", questions: medicine.filter((q) => !q.duplicateOf), allQuestions: medicine, coverage: "Partial: source conversion in progress; full second source-detail, clinical and product acceptance remain." },
  s2surg: { label: "Surgery", questions: surgery.filter((q) => !q.duplicateOf), allQuestions: surgery, coverage: "Partial: source conversion in progress; full second source-detail, clinical and product acceptance remain." },
  s2obgyn: { label: "OB/GYN", questions: obgyn.filter((q) => !q.duplicateOf), allQuestions: obgyn, coverage: "Partial: source conversion in progress; full second source-detail, clinical and product acceptance remain." },
};
