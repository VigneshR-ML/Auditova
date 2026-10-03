import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Auditova",
    short_name: "Auditova",
    description:
      "Examine public evidence for and against a product idea before investing in it.",
    start_url: "/",
    display: "standalone",
    background_color: "#f3f0e8",
    theme_color: "#121212",
  };
}
