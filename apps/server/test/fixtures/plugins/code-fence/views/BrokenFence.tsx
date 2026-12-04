export default function BrokenFence(): never {
  throw new Error("This renderer always fails, so the plain code block shows.");
}
