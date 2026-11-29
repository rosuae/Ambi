import { notFound, redirect } from "next/navigation";

// Any unknown page lands on the app. Public files and the /orbit rewrite match before this route.
// (app/not-found.tsx alone does nothing here: with no App Router pages Next serves its static /404.)
export default async function CatchAll({ params }: { params: Promise<{ slug: string[] }> }) {
  const [first] = (await params).slug;
  // A missing data file or asset must stay a real 404, not an HTML page that breaks r.json().
  if (first === "data" || first === "orbit" || first.includes(".")) notFound();
  redirect("/orbit");
}
