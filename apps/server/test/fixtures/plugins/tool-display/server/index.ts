export default function toolDisplay() {
  return {
    add_card: (input: { readonly title: string }) => ({ id: 1, title: input.title }),
    break_card: () => ({ ok: true }),
  };
}
