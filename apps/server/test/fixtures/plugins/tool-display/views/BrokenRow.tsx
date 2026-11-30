export default function BrokenRow(): never {
  throw new Error("This display always fails, so the default row shows.");
}
