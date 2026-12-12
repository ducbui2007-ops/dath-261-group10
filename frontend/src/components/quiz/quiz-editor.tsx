"use client";

import * as React from "react";
import { GripVertical, CircleCheck, TriangleAlert } from "lucide-react";
import { QuestionBuilder } from "@/components/quiz/question-builder";
import { QuestionImport } from "@/components/quiz/question-import";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  questionWarning, reorderQuestions, selectedOptionIndices, validPoints,
  cloneQuizDraft,
  createQuestionDraft,
  quizDraftsEqual,
  toSharedQuiz,
  validateQuizDraft,
  type InstructorQuizDraft,
  type QuizErrors,
  type QuizSettingsDraft,
  type QuestionDraft,
} from "@/lib/instructor-quiz";
import { cn } from "@/lib/utils";
import { appendImportedQuestions, type ImportedQuestion } from "@/lib/quiz-question-import";

interface QuizEditorProps {
  initialValue: InstructorQuizDraft;
  placementLabel: string;
  onApply: (draft: InstructorQuizDraft) => void;
  onCheckpoint: (draft: InstructorQuizDraft) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

type PendingAction = { kind: "close" | "reset" } | { kind: "remove"; questionId: string };

const NOTICE = "This draft is stored in the current course editing session. Refreshing the page discards it.";

export function QuizEditor({ initialValue, placementLabel, onApply, onCheckpoint, onClose, onDirtyChange }: QuizEditorProps) {
  const [initialDraft, setInitialDraft] = React.useState(() => cloneQuizDraft(initialValue));
  const [draft, setDraft] = React.useState(() => cloneQuizDraft(initialDraft));
  const [errors, setErrors] = React.useState<QuizErrors>({});
  const [preview, setPreview] = React.useState<InstructorQuizDraft | null>(null);
  const [pendingAction, setPendingAction] = React.useState<PendingAction | null>(null);
  const [selectedId, select] = React.useState(initialDraft.questions[0]?.id);
  const [saved, setSaved] = React.useState(false);
  const active = draft.questions.find(q => q.id === selectedId) ?? draft.questions[0];
  const dragged = React.useRef<string | null>(null);
  const [focusFieldId, setFocusFieldId] = React.useState<string | null>(null);
  const [importSession, setImportSession] = React.useState(0);
  const touchedQuestionsRef = React.useRef(new Set<string>());


  const titleRef = React.useRef<HTMLInputElement>(null);
  const confirmationRef = React.useRef<HTMLDialogElement>(null);
  const keepEditingRef = React.useRef<HTMLButtonElement>(null);
  const confirmationTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  const addQuestionRef = React.useRef<HTMLButtonElement>(null);
  const isDirty = !quizDraftsEqual(draft, initialDraft);
  const sharedPreview = preview ? toSharedQuiz(preview, { includeLocalSettings: false }) : undefined;
  const confirmationCopy = pendingAction?.kind === "reset"
    ? { title: "Reset quiz changes?", description: "Restore the last course draft.", action: "Reset Quiz Changes" }
    : pendingAction?.kind === "remove"
      ? { title: "Remove this question?", description: "This removes the question and its answer options from this quiz draft.", action: "Remove Question" }
      : { title: "Discard quiz edits?", description: "Changes in this editor will be discarded. The course draft will remain unchanged.", action: "Discard Quiz Changes" };

  React.useEffect(() => {
    titleRef.current?.focus();
  }, []);

  React.useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange]);
  React.useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  React.useEffect(() => {
    if (!focusFieldId) return;
    const field = document.getElementById(focusFieldId);
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
    setFocusFieldId(null);
  }, [focusFieldId, selectedId]);

  React.useEffect(() => {
    if (pendingAction) {
      if (!confirmationRef.current?.open) confirmationRef.current?.showModal();
      keepEditingRef.current?.focus();
    } else {
      confirmationRef.current?.close();
    }
  }, [pendingAction]);

  const updateDraft = (update: (current: InstructorQuizDraft) => InstructorQuizDraft) => {
    setSaved(false);
    setDraft(update);
    setErrors({});
    setPreview(null);
  };

  const updateSetting = <K extends keyof QuizSettingsDraft>(name: K, value: QuizSettingsDraft[K]) => {
    updateDraft((current) => ({ ...current, settings: { ...current.settings, [name]: value } }));
  };

  const confirm = (action: PendingAction, trigger: HTMLButtonElement | null) => {
    confirmationTriggerRef.current = trigger;
    setPendingAction(action);
  };

  const checkpoint = () => {
    onCheckpoint(cloneQuizDraft(draft));
    setInitialDraft(cloneQuizDraft(draft));
    setSaved(true);
  };

  const requestClose = () => {
    if (isDirty) confirm({ kind: "close" }, closeButtonRef.current);
    else onClose();
  };

  const reset = () => {
    setDraft(cloneQuizDraft(initialDraft));
    setErrors({});
    setPreview(null);
    select(initialDraft.questions[0]?.id);
    setSaved(false);
    touchedQuestionsRef.current.clear();
    setImportSession((current) => current + 1);
  };

  const removeQuestion = (questionId: string) => {
    updateDraft((current) => ({ ...current, questions: current.questions.filter((question) => question.id !== questionId) }));
    touchedQuestionsRef.current.delete(questionId);
    const index = draft.questions.findIndex(q => q.id === questionId);
    select((draft.questions[index + 1] ?? draft.questions[index - 1])?.id);
  };

  const addQuestion = () => {
    const question = { ...createQuestionDraft(), points: draft.defaultPoints ?? "1" };
    select(question.id);
    updateDraft((current) => ({ ...current, questions: [...current.questions, question] }));
    setFocusFieldId(`${question.id}-prompt`);
  };

  const importQuestions = (incoming: ImportedQuestion[]) => {
    const first = draft.questions[0];
    const replacePlaceholder = draft.questions.length === 1 && !touchedQuestionsRef.current.has(first.id) &&
      !first.prompt.trim() && first.options.every((option) => !option.trim()) && !selectedOptionIndices(first).length;
    const questions = appendImportedQuestions(draft.questions, incoming, replacePlaceholder);
    const firstNewQuestion = questions.find((question) => !draft.questions.some((existing) => existing.id === question.id));
    updateDraft((current) => ({ ...current, questions }));
    if (firstNewQuestion) select(firstNewQuestion.id);
    if (firstNewQuestion) setFocusFieldId(`${firstNewQuestion.id}-prompt`);
  };

  const validate = () => {
    const nextErrors = validateQuizDraft(draft, { includeLocalSettings: false });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length === 0) return true;
    const fieldOrder = ["quiz-title", "quiz-questions", ...draft.questions.flatMap((question) => [
      `${question.id}-prompt`, `${question.id}-correct`,
      ...question.options.map((_, index) => `${question.id}-options-${index}`), `${question.id}-points`,
    ]), "quiz-time-limit", "quiz-max-attempts"];
    const firstInvalid = fieldOrder.find((id) => Boolean(nextErrors[id]));
    const question = draft.questions.find((item) => firstInvalid?.startsWith(`${item.id}-`));
    if (question) select(question.id);
    if (firstInvalid) setFocusFieldId(firstInvalid);
    return false;
  };

  return (
    <section data-component="QuizEditor" className="mx-auto min-h-screen max-w-7xl px-3 py-6 sm:px-6 lg:px-8">
      <div className="quiz-editor__content_01 space-y-6">
        <div className="quiz-editor__header_01 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="quiz-editor__heading_01 min-w-0 space-y-2">
            <h2 id="quiz-editor-title" className="quiz-editor__title_01 font-display text-2xl font-bold tracking-tight">Quiz Editor</h2>
            <p className="quiz-editor__placement_01 break-words text-sm font-medium">{placementLabel}</p>
            <p id="quiz-editor-description" className="quiz-editor__notice_01 text-sm text-muted-foreground">{NOTICE}</p>
          </div>
          <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={checkpoint}>Save Draft</Button>
          <Button ref={closeButtonRef} type="button" variant="outline" onClick={requestClose}
            className="quiz-editor__close_01 shrink-0">Back to Course</Button>
          </div>
        </div>

        <form noValidate onSubmit={(event) => {
          event.preventDefault();
          if (validate()) setPreview(cloneQuizDraft(draft));
        }} className="quiz-editor__form_01 space-y-6">
          <div className="quiz-editor__title-field_01 space-y-2">
            <label htmlFor="quiz-title" className="quiz-editor__label_01 block text-sm font-medium">Quiz title</label>
            <Input ref={titleRef} id="quiz-title" value={draft.title} required aria-invalid={Boolean(errors["quiz-title"])}
              aria-describedby={errors["quiz-title"] ? "quiz-title-error" : undefined}
              onChange={(event) => updateDraft((current) => ({ ...current, title: event.target.value }))}
              className={cn("quiz-editor__title-input_01", errors["quiz-title"] && "border-destructive")} />
            {errors["quiz-title"] && <p id="quiz-title-error" role="alert" className="quiz-editor__error_01 text-sm text-destructive">{errors["quiz-title"]}</p>}
          </div>

          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,27fr)_minmax(0,73fr)]">
            <aside id="quiz-questions" tabIndex={-1} className="min-w-0 space-y-3 rounded-xl border bg-card p-4 lg:sticky lg:top-20">
              <h3 className="font-display text-lg font-bold">Questions</h3>
              <p className="text-sm text-muted-foreground">{draft.questions.length} {draft.questions.length === 1 ? "question" : "questions"} · Total points: {Number(draft.questions.reduce((sum, q) => sum + (validPoints(q.points) ? Number(q.points) : 0), 0).toFixed(2))}</p>
              <ol className="max-h-56 space-y-2 overflow-y-auto lg:max-h-[55vh]">
                {draft.questions.map((q, i) => {
                  const warning = questionWarning(q);
                  const move = (from: string) => updateDraft(current => ({ ...current, questions: reorderQuestions(current.questions, from, q.id) }));
                  return <li key={q.id} className={cn("flex rounded-lg border", active?.id === q.id && "border-primary bg-primary/5")}
                    onDragOver={e => { if (dragged.current) e.preventDefault(); }}
                    onDrop={e => { e.preventDefault(); if (dragged.current) move(dragged.current); dragged.current = null; }}>
                    <button type="button" draggable aria-label={`Reorder question ${i + 1} with the Up or Down arrow key`} title="Drag or use the Up and Down arrow keys" className="cursor-grab px-1 text-muted-foreground"
                      onDragStart={e => { dragged.current = q.id; e.dataTransfer.setData("text/plain", q.id); }}
                      onDragEnd={() => { dragged.current = null; }}
                      onKeyDown={e => {
                        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                        e.preventDefault();
                        const other = draft.questions[i + (e.key === "ArrowUp" ? -1 : 1)];
                        if (other) move(other.id);
                      }}><GripVertical size={16}/></button>
                    <button type="button" aria-pressed={q.id === active?.id} onClick={() => select(q.id)} className="min-w-0 flex-1 space-y-1 p-2 text-left">
                      <span className="block text-xs font-semibold">Question {String(i + 1).padStart(2, "0")}</span>
                      <span className="line-clamp-2 break-words text-sm">{q.prompt.trim() || "No question text yet"}</span>
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">{warning ? <TriangleAlert size={14} className="shrink-0 text-amber-600"/> : <CircleCheck size={14} className="shrink-0 text-green-600"/>}{warning || "Complete"}</span>
                    </button>
                  </li>;
                })}
              </ol>
              <Button ref={addQuestionRef} type="button" variant="outline" onClick={addQuestion}>Add Question</Button>
              {errors["quiz-questions"] && <p role="alert">{errors["quiz-questions"]}</p>}
            </aside>
            <div className="min-w-0 space-y-2">{active ? <QuestionBuilder key={active.id} question={active} index={draft.questions.indexOf(active)} errors={errors}
              onChange={next => {
                touchedQuestionsRef.current.add(active.id);
                updateDraft(current => ({ ...current, questions: current.questions.map(q => q.id === active.id ? next : q) }));
              }}
              onApplyPoints={() => {
                if (window.confirm("Apply these points to all current and future questions?")) {
                  updateDraft(current => ({ ...current, defaultPoints: active.points, questions: current.questions.map(q => ({ ...q, points: active.points })) }));
                }
              }}
              onSave={checkpoint}
              onRemove={() => confirm({ kind: "remove", questionId: active.id }, document.activeElement as HTMLButtonElement)} />
              : <p className="rounded-xl border border-dashed p-8 text-muted-foreground">Add your first question to start this quiz.</p>}
              {saved && <p role="status" className="text-sm text-muted-foreground">Changes saved to the course draft for this session.</p>}
            </div>
          </div>
          <QuestionImport key={`${importSession}-${draft.defaultPoints}`} defaultPoints={draft.defaultPoints ?? "1"} onConfirm={importQuestions} />

          <Card className="quiz-editor__settings_01 rounded-[15px]">
            <CardHeader className="quiz-editor__settings-header_01">
              <h3 className="quiz-editor__section-title_02 font-display text-xl font-bold">Quiz Settings</h3>
              <p className="text-sm text-muted-foreground">Time limit and attempts are saved with course changes.</p>
            </CardHeader>
            <CardContent className="quiz-editor__settings-fields_01 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="quiz-editor__time-limit_01 space-y-2">
                <label htmlFor="quiz-time-limit" className="quiz-editor__label_02 block text-sm font-medium">Time Limit (minutes)</label>
                <Input id="quiz-time-limit" type="number" step="1" min="1" placeholder="No limit" value={draft.settings.timeLimitMinutes}
                  onChange={(event) => updateSetting("timeLimitMinutes", event.target.value)} aria-invalid={Boolean(errors["quiz-time-limit"])}
                  aria-describedby={errors["quiz-time-limit"] ? "quiz-time-limit-error" : undefined} className="quiz-editor__time-input_01" />
                {errors["quiz-time-limit"] && <p id="quiz-time-limit-error" role="alert" className="quiz-editor__error_03 text-sm text-destructive">{errors["quiz-time-limit"]}</p>}
              </div>
              <label className="quiz-editor__unlimited_01 flex items-center gap-2 text-sm font-medium sm:col-span-2">
                <input type="checkbox" checked={draft.settings.unlimitedAttempts}
                  onChange={(event) => updateSetting("unlimitedAttempts", event.target.checked)} className="quiz-editor__unlimited-checkbox_01 h-4 w-4 accent-primary" />
                Unlimited attempts
              </label>
              <div className="quiz-editor__max-attempts_01 space-y-2">
                <label htmlFor="quiz-max-attempts" className="quiz-editor__label_06 block text-sm font-medium">Maximum Attempts</label>
                <Input id="quiz-max-attempts" type="number" min="1" step="1" value={draft.settings.maxAttempts} disabled={draft.settings.unlimitedAttempts}
                  onChange={(event) => updateSetting("maxAttempts", event.target.value)} aria-invalid={Boolean(errors["quiz-max-attempts"])}
                  aria-describedby={errors["quiz-max-attempts"] ? "quiz-max-attempts-error" : undefined} className="quiz-editor__attempts-input_01" />
                {errors["quiz-max-attempts"] && <p id="quiz-max-attempts-error" role="alert" className="quiz-editor__error_07 text-sm text-destructive">{errors["quiz-max-attempts"]}</p>}
              </div>
            </CardContent>
          </Card>

          <div className="quiz-editor__actions_01 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button type="submit" className="quiz-editor__review_01">Review Quiz</Button>
            <Button type="button" variant="outline" onClick={(event) => {
              if (isDirty) confirm({ kind: "reset" }, event.currentTarget);
              else reset();
            }} className="quiz-editor__reset_01">Reset</Button>
            <Button type="button" onClick={() => {
              onApply(cloneQuizDraft(draft));
            }} className="quiz-editor__apply_01">Save Draft and Return</Button>
            {isDirty && <Badge variant="outline" className="quiz-editor__dirty_01 self-center">Unsaved quiz edits</Badge>}
          </div>
        </form>

        {preview && sharedPreview && (
          <Card aria-live="polite" className="quiz-editor__preview_01 rounded-[15px]">
            <CardHeader className="quiz-editor__preview-header_01 space-y-2">
              <h3 className="quiz-editor__section-title_03 font-display text-xl font-bold">Quiz Preview</h3>
              <Badge variant="outline" className="quiz-editor__preview-badge_01 self-start">Preview only — not saved</Badge>
              <p className="quiz-editor__preview-notice_01 text-sm text-muted-foreground">{NOTICE}</p>
            </CardHeader>
            <CardContent className="quiz-editor__preview-body_01 space-y-6">
              <h4 className="quiz-editor__preview-title_01 break-words font-display text-lg font-bold">{sharedPreview.title}</h4>
              <dl className="quiz-editor__preview-settings_01 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <div className="quiz-editor__preview-setting_01"><dt className="quiz-editor__preview-label_01 font-medium">Placement</dt><dd className="quiz-editor__preview-value_01 break-words text-muted-foreground">{placementLabel}</dd></div>
                <div className="quiz-editor__preview-setting_02"><dt className="quiz-editor__preview-label_02 font-medium">Time Limit</dt><dd className="quiz-editor__preview-value_02 text-muted-foreground">{sharedPreview.timeLimitMinutes ? `${sharedPreview.timeLimitMinutes} minutes` : "No limit"}</dd></div>
                <div className="quiz-editor__preview-setting_05"><dt className="quiz-editor__preview-label_05 font-medium">Attempts</dt><dd className="quiz-editor__preview-value_05 text-muted-foreground">{preview.settings.unlimitedAttempts ? "Unlimited" : Number(preview.settings.maxAttempts)}</dd></div>
              </dl>
              <ol className="quiz-editor__preview-questions_01 space-y-4">
                {preview.questions.map((question, index) => (
                  <li key={question.id} className="quiz-editor__preview-question_01 space-y-3 rounded-lg border border-border p-4">
                    <p className="quiz-editor__preview-prompt_01 whitespace-pre-wrap break-words font-medium">{index + 1}. {question.prompt}</p>
                    <ol className="quiz-editor__preview-options_01 space-y-2">
                      {question.options.map((option, optionIndex) => (
                        <li key={optionIndex} className="quiz-editor__preview-option_01 flex items-start gap-2 text-sm">
                          <span className="quiz-editor__preview-option-text_01 min-w-0 whitespace-pre-wrap break-words">{"ABCD"[optionIndex]}. {option}</span>
                          {selectedOptionIndices(question).includes(optionIndex) && <Badge variant="secondary" className="quiz-editor__correct_01 shrink-0">Correct</Badge>}
                        </li>
                      ))}
                    </ol>
                    <p className="quiz-editor__preview-points_01 text-sm text-muted-foreground">Points: {question.points}</p>
                    <p className="quiz-editor__preview-explanation_01 whitespace-pre-wrap break-words text-sm text-muted-foreground">Explanation: {question.explanation || "Not provided"}</p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        )}
      </div>

      <dialog ref={confirmationRef} aria-labelledby="quiz-confirm-title" aria-describedby="quiz-confirm-description"
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setPendingAction(null);
        }}
        onClose={(event) => {
          event.stopPropagation();
          setPendingAction(null);
          const trigger = confirmationTriggerRef.current;
          if (trigger?.isConnected && !trigger.disabled) trigger.focus();
          else addQuestionRef.current?.focus();
        }}
        className="quiz-editor__confirmation_01 w-[calc(100%_-_2rem)] max-w-md rounded-[15px] border border-border bg-card p-6 text-card-foreground shadow-lg backdrop:bg-black/50">
        <h2 id="quiz-confirm-title" className="quiz-editor__confirmation-title_01 font-display text-xl font-bold">{confirmationCopy.title}</h2>
        <p id="quiz-confirm-description" className="quiz-editor__confirmation-description_01 mt-3 text-sm text-muted-foreground">{confirmationCopy.description}</p>
        <div className="quiz-editor__confirmation-actions_01 mt-6 flex flex-col gap-3 sm:flex-row">
          <Button ref={keepEditingRef} type="button" variant="outline" onClick={() => setPendingAction(null)} className="quiz-editor__keep-editing_01">Keep Editing</Button>
          <Button type="button" variant="destructive" onClick={() => {
            if (pendingAction?.kind === "close") onClose();
            else if (pendingAction?.kind === "reset") reset();
            else if (pendingAction?.kind === "remove") removeQuestion(pendingAction.questionId);
            setPendingAction(null);
          }} className="quiz-editor__confirm_01">{confirmationCopy.action}</Button>
        </div>
      </dialog>
    </section>
  );
}
