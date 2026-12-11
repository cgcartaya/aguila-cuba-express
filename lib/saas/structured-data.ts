const schema = "https://schema.org";

export function serializeStructuredData(data: object) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function publicImage(image: string | null | undefined, url: string) {
  if (!image) return undefined;
  try {
    const asset = new URL(image, url);
    if (asset.protocol === "https:" || asset.protocol === "http:") return asset.href;
  } catch {
    return undefined;
  }
}

export function organizationData(name: string, url: string, logo?: string | null) {
  return {
    "@context": schema,
    "@type": "Organization",
    "@id": `${url}/#organization`,
    name,
    url,
    logo: publicImage(logo, url),
  };
}

export function breadcrumbData(entries: { name: string; url: string }[]) {
  return {
    "@context": schema,
    "@type": "BreadcrumbList",
    itemListElement: entries.map(({ name, url }, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: url,
    })),
  };
}

export function productData({
  name, url, image, description, price, stock,
}: {
  name: string;
  url: string;
  image: string | null;
  description: string;
  price: number;
  stock: number;
}) {
  return {
    "@context": schema,
    "@type": "Product",
    name,
    url,
    image: publicImage(image, url),
    ...(description ? { description } : {}),
    ...(Number.isFinite(price) && price > 0 && Number.isFinite(stock) ? {
      offers: {
        "@type": "Offer",
        url,
        price: price.toFixed(2),
        priceCurrency: "USD",
        availability: `${schema}/${stock > 0 ? "InStock" : "OutOfStock"}`,
      },
    } : {}),
  };
}
