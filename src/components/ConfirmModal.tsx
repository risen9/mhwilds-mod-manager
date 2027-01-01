import { useUi } from "../lib/store";
import { Button, Modal } from "./ui";

/** Shows the question from `ask`. Closing it in any way counts as Cancel. */
export function ConfirmModal() {
  const question = useUi((s) => s.question);
  if (!question) return null;
  return (
    <Modal open onClose={() => question.answer(false)}>
      <div className="space-y-5 p-6">
        <p className="pr-8 text-sm">{question.text}</p>
        <div className="flex justify-end gap-2">
          <Button autoFocus onClick={() => question.answer(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => question.answer(true)}>
            {question.action}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
