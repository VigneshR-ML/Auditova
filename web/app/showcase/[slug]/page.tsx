import { PublicShowcaseRecord } from "@/app/_components/public-showcase-record";

export default async function ShowcasePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <PublicShowcaseRecord slug={slug} />;
}
