import { redirect } from "next/navigation";

type ShortStatementParams = {
  params: Promise<{ addr: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// Short verification link printed on income statements. Redirects to the
// read-only statement view so the URL on paper stays compact.
export default async function ShortStatementPage({
  params,
  searchParams,
}: ShortStatementParams) {
  const { addr } = await params;
  const query = await searchParams;
  const target = new URLSearchParams();
  target.set("addr", addr);
  const from = query.from;
  const to = query.to;
  if (typeof from === "string") target.set("from", from);
  if (typeof to === "string") target.set("to", to);
  redirect(`/statement?${target.toString()}`);
}
