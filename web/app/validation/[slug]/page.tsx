import { PublicValidationForm } from "@/app/_components/public-validation-form";

export default async function ValidationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <PublicValidationForm slug={slug} />;
}
