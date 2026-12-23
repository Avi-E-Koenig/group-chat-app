import type { MetadataRoute } from "next";
import { readSiteUrl } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = readSiteUrl(process.env);
  return ["/", "/guest", "/privacy"].map((path) => ({ url: new URL(path, site).href }));
}
