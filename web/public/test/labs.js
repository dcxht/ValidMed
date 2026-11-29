// USMLE Laboratory Values reference table.
// Source: "USMLE Laboratory Values", Step 1 Sample Items PDF, pages 8-10,
// https://www.usmle.org/sites/default/files/2021-10/Step_1_Sample_Items.pdf
// Ranges and units transcribed from that table; verified against the source text.
// Fields: s = section, n = name, r = reference range, si = SI reference interval.
// "\n" inside r/si separates sub-rows (e.g. Male / Female).
window.LAB_ROWS = [
  // SERUM - General Chemistry
  {s:"Serum - General Chemistry", n:"Sodium (Na+)", r:"136-146 mEq/L", si:"136-146 mmol/L"},
  {s:"Serum - General Chemistry", n:"Potassium (K+)", r:"3.5-5.0 mEq/L", si:"3.5-5.0 mmol/L"},
  {s:"Serum - General Chemistry", n:"Chloride (Cl-)", r:"95-105 mEq/L", si:"95-105 mmol/L"},
  {s:"Serum - General Chemistry", n:"Bicarbonate (HCO3-)", r:"22-28 mEq/L", si:"22-28 mmol/L"},
  {s:"Serum - General Chemistry", n:"Urea nitrogen", r:"7-18 mg/dL", si:"2.5-6.4 mmol/L"},
  {s:"Serum - General Chemistry", n:"Creatinine", r:"0.6-1.2 mg/dL", si:"53-106 \u03bcmol/L"},
  {s:"Serum - General Chemistry", n:"Glucose", r:"Fasting: 70-100 mg/dL\nRandom, non-fasting: <140 mg/dL", si:"3.8-5.6 mmol/L\n<7.77 mmol/L"},
  {s:"Serum - General Chemistry", n:"Calcium", r:"8.4-10.2 mg/dL", si:"2.1-2.6 mmol/L"},
  {s:"Serum - General Chemistry", n:"Magnesium (Mg2+)", r:"1.5-2.0 mg/dL", si:"0.75-1.0 mmol/L"},
  {s:"Serum - General Chemistry", n:"Phosphorus (inorganic)", r:"3.0-4.5 mg/dL", si:"1.0-1.5 mmol/L"},
  // SERUM - Hepatic
  {s:"Serum - Hepatic", n:"Alanine aminotransferase (ALT)", r:"10-40 U/L", si:"10-40 U/L"},
  {s:"Serum - Hepatic", n:"Aspartate aminotransferase (AST)", r:"12-38 U/L", si:"12-38 U/L"},
  {s:"Serum - Hepatic", n:"Alkaline phosphatase", r:"25-100 U/L", si:"25-100 U/L"},
  {s:"Serum - Hepatic", n:"Bilirubin, total // direct", r:"0.1-1.0 mg/dL // 0.0-0.3 mg/dL", si:"2-17 \u03bcmol/L // 0-5 \u03bcmol/L"},
  {s:"Serum - Hepatic", n:"Proteins, total", r:"6.0-7.8 g/dL", si:"60-78 g/L"},
  {s:"Serum - Hepatic", n:"Albumin", r:"3.5-5.5 g/dL", si:"35-55 g/L"},
  {s:"Serum - Hepatic", n:"Globulin", r:"2.3-3.5 g/dL", si:"23-35 g/L"},
  // SERUM - Other
  {s:"Serum - Other", n:"Amylase", r:"25-125 U/L", si:"25-125 U/L"},
  {s:"Serum - Other", n:"Lipase", r:"13-60 U/L", si:"13-60 U/L"},
  {s:"Serum - Other", n:"Creatinine clearance", r:"Male: 97-137 mL/min\nFemale: 88-128 mL/min", si:"97-137 mL/min\n88-128 mL/min"},
  {s:"Serum - Other", n:"Creatine kinase", r:"Male: 25-90 U/L\nFemale: 10-70 U/L", si:"25-90 U/L\n10-70 U/L"},
  {s:"Serum - Other", n:"Lactate dehydrogenase", r:"45-200 U/L", si:"45-200 U/L"},
  {s:"Serum - Other", n:"Osmolality", r:"275-295 mOsmol/kg H2O", si:"275-295 mOsmol/kg H2O"},
  {s:"Serum - Other", n:"Troponin I", r:"\u22640.04 ng/mL", si:"\u22640.04 \u00b5g/L"},
  {s:"Serum - Other", n:"Uric acid", r:"3.0-8.2 mg/dL", si:"0.18-0.48 mmol/L"},
  // SERUM - Lipids
  {s:"Serum - Lipids", n:"Cholesterol, total", r:"Normal: <200 mg/dL\nHigh: >240 mg/dL", si:"<5.2 mmol/L\n>6.2 mmol/L"},
  {s:"Serum - Lipids", n:"HDL", r:"40-60 mg/dL", si:"1.0-1.6 mmol/L"},
  {s:"Serum - Lipids", n:"LDL", r:"<160 mg/dL", si:"<4.2 mmol/L"},
  {s:"Serum - Lipids", n:"Triglycerides", r:"Normal: <150 mg/dL\nBorderline: 151-199 mg/dL", si:"<1.70 mmol/L\n1.71-2.25 mmol/L"},
  // SERUM - Iron Studies
  {s:"Serum - Iron Studies", n:"Ferritin", r:"Male: 20-250 ng/mL\nFemale: 10-120 ng/mL", si:"20-250 \u03bcg/L\n10-120 \u03bcg/L"},
  {s:"Serum - Iron Studies", n:"Iron", r:"Male: 65-175 \u00b5g/dL\nFemale: 50-170 \u00b5g/dL", si:"11.6-31.3 \u03bcmol/L\n9.0-30.4 \u03bcmol/L"},
  {s:"Serum - Iron Studies", n:"Total iron-binding capacity", r:"250-400 \u00b5g/dL", si:"44.8-71.6 \u03bcmol/L"},
  {s:"Serum - Iron Studies", n:"Transferrin", r:"200-360 mg/dL", si:"2.0-3.6 g/L"},
  // SERUM - Endocrine
  {s:"Serum - Endocrine", n:"Follicle-stimulating hormone (FSH)", r:"Male: 4-25 mIU/mL\nFemale: premenopause 4-30 mIU/mL\nmidcycle peak 10-90 mIU/mL\npostmenopause 40-250 mIU/mL", si:"4-25 IU/L\n4-30 IU/L\n10-90 IU/L\n40-250 IU/L"},
  {s:"Serum - Endocrine", n:"Luteinizing hormone (LH)", r:"Male: 6-23 mIU/mL\nFemale: follicular phase 5-30 mIU/mL\nmidcycle 75-150 mIU/mL\npostmenopause 30-200 mIU/mL", si:"6-23 IU/L\n5-30 IU/L\n75-150 IU/L\n30-200 IU/L"},
  {s:"Serum - Endocrine", n:"Growth hormone - arginine stimulation", r:"Fasting: <5 ng/mL\nProvocative stimuli: >7 ng/mL", si:"<5 \u03bcg/L\n>7 \u03bcg/L"},
  {s:"Serum - Endocrine", n:"Prolactin (hPRL)", r:"Male: <17 ng/mL\nFemale: <25 ng/mL", si:"<17 \u03bcg/L\n<25 \u03bcg/L"},
  {s:"Serum - Endocrine", n:"Cortisol", r:"0800 h: 5-23 \u03bcg/dL\n1600 h: 3-15 \u03bcg/dL\n2000 h: <50% of 0800 h", si:"138-635 nmol/L\n82-413 nmol/L\nFraction of 0800 h: <0.50"},
  {s:"Serum - Endocrine", n:"TSH", r:"0.4-4.0 \u03bcU/mL", si:"0.4-4.0 mIU/L"},
  {s:"Serum - Endocrine", n:"Triiodothyronine (T3) (RIA)", r:"100-200 ng/dL", si:"1.5-3.1 nmol/L"},
  {s:"Serum - Endocrine", n:"Triiodothyronine (T3) resin uptake", r:"25%-35%", si:"0.25-0.35"},
  {s:"Serum - Endocrine", n:"Thyroxine (T4)", r:"5-12 \u03bcg/dL", si:"64-155 nmol/L"},
  {s:"Serum - Endocrine", n:"Free T4", r:"0.9-1.7 ng/dL", si:"12.0-21.9 pmol/L"},
  {s:"Serum - Endocrine", n:"Thyroidal iodine (123I) uptake", r:"8%-30% of administered dose/24 h", si:"0.08-0.30/24 h"},
  {s:"Serum - Endocrine", n:"Intact PTH", r:"10-60 pg/mL", si:"10-60 ng/L"},
  {s:"Serum - Endocrine", n:"17-Hydroxycorticosteroids", r:"Male: 3.0-10.0 mg/24 h\nFemale: 2.0-8.0 mg/24 h", si:"8.2-27.6 \u03bcmol/24 h\n5.5-22.0 \u03bcmol/24 h"},
  {s:"Serum - Endocrine", n:"17-Ketosteroids, total", r:"Male: 8-20 mg/24 h\nFemale: 6-15 mg/24 h", si:"28-70 \u03bcmol/24 h\n21-52 \u03bcmol/24 h"},
  // SERUM - Immunoglobulins
  {s:"Serum - Immunoglobulins", n:"IgA", r:"76-390 mg/dL", si:"0.76-3.90 g/L"},
  {s:"Serum - Immunoglobulins", n:"IgE", r:"0-380 IU/mL", si:"0-380 kIU/L"},
  {s:"Serum - Immunoglobulins", n:"IgG", r:"650-1500 mg/dL", si:"6.5-15.0 g/L"},
  {s:"Serum - Immunoglobulins", n:"IgM", r:"50-300 mg/dL", si:"0.5-3.0 g/L"},
  // GASES, ARTERIAL BLOOD (ROOM AIR)
  {s:"Gases, Arterial Blood (Room Air)", n:"Po2", r:"75-105 mm Hg", si:"10.0-14.0 kPa"},
  {s:"Gases, Arterial Blood (Room Air)", n:"Pco2", r:"33-45 mm Hg", si:"4.4-5.9 kPa"},
  {s:"Gases, Arterial Blood (Room Air)", n:"pH", r:"7.35-7.45", si:"[H+] 36-44 nmol/L"},
  // CEREBROSPINAL FLUID
  {s:"Cerebrospinal Fluid", n:"Cell count", r:"0-5/mm3", si:"0-5 \u00d7 10\u2076/L"},
  {s:"Cerebrospinal Fluid", n:"Chloride", r:"118-132 mEq/L", si:"118-132 mmol/L"},
  {s:"Cerebrospinal Fluid", n:"Gamma globulin", r:"3%-12% total proteins", si:"0.03-0.12"},
  {s:"Cerebrospinal Fluid", n:"Glucose", r:"40-70 mg/dL", si:"2.2-3.9 mmol/L"},
  {s:"Cerebrospinal Fluid", n:"Pressure", r:"70-180 mm H2O", si:"70-180 mm H2O"},
  {s:"Cerebrospinal Fluid", n:"Proteins, total", r:"<40 mg/dL", si:"<0.40 g/L"},
  // HEMATOLOGIC - Complete Blood Count
  {s:"Hematologic - Complete Blood Count", n:"Hematocrit", r:"Male: 41%-53%\nFemale: 36%-46%", si:"0.41-0.53\n0.36-0.46"},
  {s:"Hematologic - Complete Blood Count", n:"Hemoglobin, blood", r:"Male: 13.5-17.5 g/dL\nFemale: 12.0-16.0 g/dL", si:"135-175 g/L\n120-160 g/L"},
  {s:"Hematologic - Complete Blood Count", n:"Mean corpuscular hemoglobin (MCH)", r:"25-35 pg/cell", si:"0.39-0.54 fmol/cell"},
  {s:"Hematologic - Complete Blood Count", n:"Mean corpuscular hemoglobin conc. (MCHC)", r:"31%-36% Hb/cell", si:"4.8-5.6 mmol Hb/L"},
  {s:"Hematologic - Complete Blood Count", n:"Mean corpuscular volume (MCV)", r:"80-100 \u03bcm3", si:"80-100 fL"},
  {s:"Hematologic - Complete Blood Count", n:"Plasma volume", r:"Male: 25-43 mL/kg\nFemale: 28-45 mL/kg", si:"0.025-0.043 L/kg\n0.028-0.045 L/kg"},
  {s:"Hematologic - Complete Blood Count", n:"Red cell volume", r:"Male: 20-36 mL/kg\nFemale: 19-31 mL/kg", si:"0.020-0.036 L/kg\n0.019-0.031 L/kg"},
  {s:"Hematologic - Complete Blood Count", n:"Leukocyte count (WBC)", r:"4500-11,000/mm3", si:"4.5-11.0 \u00d7 10\u2079/L"},
  {s:"Hematologic - Complete Blood Count", n:"Neutrophils, segmented", r:"54%-62%", si:"0.54-0.62"},
  {s:"Hematologic - Complete Blood Count", n:"Neutrophils, bands", r:"3%-5%", si:"0.03-0.05"},
  {s:"Hematologic - Complete Blood Count", n:"Lymphocytes", r:"25%-33%", si:"0.25-0.33"},
  {s:"Hematologic - Complete Blood Count", n:"Monocytes", r:"3%-7%", si:"0.03-0.07"},
  {s:"Hematologic - Complete Blood Count", n:"Eosinophils", r:"1%-3%", si:"0.01-0.03"},
  {s:"Hematologic - Complete Blood Count", n:"Basophils", r:"0%-0.75%", si:"0.00-0.0075"},
  {s:"Hematologic - Complete Blood Count", n:"Platelet count", r:"150,000-400,000/mm3", si:"150-400 \u00d7 10\u2079/L"},
  // HEMATOLOGIC - Coagulation
  {s:"Hematologic - Coagulation", n:"Partial thromboplastin time (PTT/aPTT) (activated)", r:"25-40 seconds", si:"25-40 seconds"},
  {s:"Hematologic - Coagulation", n:"Prothrombin time (PT)", r:"11-15 seconds", si:"11-15 seconds"},
  {s:"Hematologic - Coagulation", n:"D-dimer", r:"\u2264250 ng/mL", si:"\u22641.4 nmol/L"},
  // HEMATOLOGIC - Other
  {s:"Hematologic - Other", n:"Reticulocyte count", r:"0.5%-1.5%", si:"0.005-0.015"},
  {s:"Hematologic - Other", n:"Erythrocyte count (RBC)", r:"Male: 4.3-5.9 million/mm3\nFemale: 3.5-5.5 million/mm3", si:"4.3-5.9 \u00d7 10\u00b9\u00b2/L\n3.5-5.5 \u00d7 10\u00b9\u00b2/L"},
  {s:"Hematologic - Other", n:"Erythrocyte sedimentation rate (Westergren)", r:"Male: 0-15 mm/h\nFemale: 0-20 mm/h", si:"0-15 mm/h\n0-20 mm/h"},
  {s:"Hematologic - Other", n:"CD4+ T-lymphocyte count", r:"\u2265500/mm3", si:"\u22650.5 \u00d7 10\u2079/L"},
  {s:"Hematologic - Endocrine", n:"Hemoglobin A1c", r:"\u22646%", si:"\u226442 mmol/mol"},
  // URINE
  {s:"Urine", n:"Calcium", r:"100-300 mg/24 h", si:"2.5-7.5 mmol/24 h"},
  {s:"Urine", n:"Osmolality", r:"50-1200 mOsmol/kg H2O", si:"50-1200 mOsmol/kg H2O"},
  {s:"Urine", n:"Oxalate", r:"8-40 \u03bcg/mL", si:"90-445 \u03bcmol/L"},
  {s:"Urine", n:"Proteins, total", r:"<150 mg/24 h", si:"<0.15 g/24 h"},
  // BMI
  {s:"Body Mass Index (BMI)", n:"BMI, adult", r:"19-25 kg/m2", si:""}
];
