import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({
	// Incremental ISR/R2 caching is intentionally disabled: this app sets
	// no-store/no-cache on API-backed responses and must not add an R2 bucket
	// before the first paid customer.
	incrementalCache: "dummy",
	tagCache: "dummy",
	queue: "dummy",
});
