import { useState } from "react";
import { Button } from "tonicode/ui";

type Interaction = { payload?: { options?: ReadonlyArray<string> } };

export default function ChoiceForm(props: {
  input?: Interaction;
  submit?: (value: unknown) => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  const options = props.input?.payload?.options ?? [];
  return (
    <div className="flex flex-wrap gap-2" data-testid="choice-form">
      {options.map((option) => (
        <Button
          key={option}
          size="sm"
          variant="outline"
          disabled={sending || props.submit === undefined}
          onClick={() => {
            setSending(true);
            void props.submit?.(option).catch(() => setSending(false));
          }}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}
