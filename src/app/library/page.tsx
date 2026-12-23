import type { Metadata } from "next";
import { LibraryView } from "@/components/LibraryView";

export const metadata: Metadata = {
  title: "Library — Narria.",
  description: "Your saved stories and listening progress.",
};

export default function LibraryPage() {
  return <LibraryView />;
}
