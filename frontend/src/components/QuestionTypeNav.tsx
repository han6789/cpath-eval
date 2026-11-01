import { Code2, ListChecks, CheckSquare, CircleCheck, TextCursorInput } from "lucide-react";
import { QUESTION_KINDS, type ExerciseKind } from "../questions";
import "../questionBank.css";
const icons = { programming: Code2, single_choice: CircleCheck, multiple_choice: ListChecks, true_false: CheckSquare, fill_blank: TextCursorInput };
export default function QuestionTypeNav({ value, onChange, disabled = false }: { value: ExerciseKind; onChange: (kind: ExerciseKind) => void; disabled?: boolean }) {
  return <nav className="question-type-nav" aria-label="练习题型">{Object.entries(QUESTION_KINDS).map(([kind, label]) => { const Icon = icons[kind as ExerciseKind]; return <button type="button" key={kind} disabled={disabled} className={value === kind ? "active" : ""} aria-current={value === kind ? "page" : undefined} onClick={() => onChange(kind as ExerciseKind)}><Icon size={18} /><span>{label}</span></button>; })}</nav>;
}
