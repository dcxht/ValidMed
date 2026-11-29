import { useEffect, useState } from "react";
import { Analytics } from "@vercel/analytics/react";
import Questions from "./components/Questions";
import RotationPdfs from "./components/RotationPdfs";
import "./App.css";

// Temporary: card practice hidden at Chet's request (2026-11-28).
// Nothing is deleted: banks, progress data, sync, and the Questions component
// all stay in place. Flip back to false to restore exactly as before.
const CARDS_HIDDEN = true;

export default function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const resources = hash === "#resources";
  return (
    <div className="app">
      <header className="app-header">
        <div className="header-row">
          <div><h1>ValidMed</h1><p className="tagline">Shelf exams + Step 2 CK</p></div>
          <a className="resources-nav" href={resources ? "#practice" : "#resources"}>{resources ? "Practice" : "Resources"}</a>
        </div>
      </header>
      <main className="app-main">
        {resources ? <RotationPdfs /> : CARDS_HIDDEN ? (
          <div className="practice-heading">
            <p>Practice cards are paused for now. Your progress is saved and nothing was deleted.</p>
            <p><a className="resources-nav" href="/test">Take an NBME practice exam &rarr;</a></p>
          </div>
        ) : <>
          <div className="practice-heading">
            <p><span className="partial-tag">Partial</span></p>
          </div>
          <Questions />
        </>}
      </main>
      <Analytics />
    </div>
  );
}
