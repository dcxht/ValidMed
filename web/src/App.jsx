import { useEffect, useState } from "react";
import { Analytics } from "@vercel/analytics/react";
import Questions from "./components/Questions";
import RotationPdfs from "./components/RotationPdfs";
import "./App.css";

// Card practice restored at the homepage (2026-12-13, Chet's request).
// The NBME exam simulator lives at /t (also still reachable at /test).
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
        {resources ? <RotationPdfs /> : <>
          <div className="practice-heading">
            <p><span className="partial-tag">Partial</span></p>
            <p><a className="resources-nav" href="/t">Take an NBME practice exam &rarr;</a></p>
          </div>
          <Questions />
        </>}
      </main>
      <Analytics />
    </div>
  );
}
