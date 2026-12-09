import CategoryClient from "./CategoryClient";

export const revalidate = 1800;
export const dynamicParams = true;

// Sin generateStaticParams Next 16 trata la ruta como dinámica y el
// `revalidate` no se aplica. Lista vacía = cada página se genera en su
// primera visita y luego se sirve desde caché (ISR).
export function generateStaticParams() {
  return [];
}

type PageProps = {
  params: Promise<{
    slug: string;
    category: string;
  }>;
};

export default async function CategoryPage({ params }: PageProps) {
  const { slug, category } = await params;

  return <CategoryClient slug={slug} category={category} />;
}
