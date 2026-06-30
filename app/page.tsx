"use client";

import dynamic from "next/dynamic";

const Experience = dynamic(() => import("@/components/Experience"), {
  ssr: false,
  loading: () => <div className="loader">Descending into Lalibela…</div>,
});

export default function Page() {
  return (
    <main>
      <Experience />
    </main>
  );
}
