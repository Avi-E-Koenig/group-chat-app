import type { MetadataRoute } from "next";
import { readSiteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    // Not /join: its pages say "noindex" themselves, and a crawler that is kept out never reads that.
    rules: { userAgent: "*", disallow: ["/app", "/api"] },
    sitemap: new URL("/sitemap.xml", readSiteUrl(process.env)).href,
  };
}
