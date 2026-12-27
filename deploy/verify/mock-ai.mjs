// Mounted only by the isolated verification overlay. No provider SDK or network.
export async function generateJson({ contents }) {
  const input = JSON.parse(contents);
  if (typeof input.text === "string") {
    return input.text === "reject-test"
      ? { allowed: false, category: "abuse" }
      : { allowed: true, category: "safe" };
  }
  throw new Error("Intentional offline provider failure");
}
