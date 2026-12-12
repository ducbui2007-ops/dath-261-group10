"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CurriculumBuilder } from "@/components/instructor/curriculum-builder";
import { CourseDeletion } from "@/components/instructor/course-deletion";
import { QuizEditor } from "@/components/quiz/quiz-editor";
import { QuizPlacementSection } from "@/components/quiz/quiz-placement-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  EMPTY_MATERIAL,
  formatFileSize,
  getMaterialContentUrl,
  getMaterialType,
  hasMaterialContent,
  hydrateMaterials,
  materialDraftsEqual,
  pruneMaterials,
  type MaterialDraft,
  type MaterialDrafts,
} from "@/lib/instructor-material";
import { deleteInstructorCourse, setCoursePublication } from "@/lib/api/instructor-courses";
import { saveCourse, type CourseWrite } from "./course-data";
import { createBuilderJournal, curriculumFields, saveCurriculum, serverId, type SaveStep } from "./builder-curriculum";
import { savedQuizDrafts, type BuilderAssessments } from "./builder-assessment-data";
import { rememberAssessments, saveBuilderAssessments } from "./builder-assessment-save";
import { cloneQuizDraft, createQuizDraft, describeQuizPlacement, pruneQuizDrafts, validateQuizDraft, type InstructorQuizDraft, type QuizPlacement } from "@/lib/instructor-quiz";
import { cn } from "@/lib/utils";
import { pruneAssignmentDrafts, type AssignmentDrafts } from "@/lib/instructor-assignment";
import type { Course } from "@/types/course";

export type CourseFormValues = Omit<CourseWrite, "isPublished">;

type CourseFormProps = { initialValues: CourseFormValues } & (
  | { mode: "create" }
  | { mode: "edit"; courseId: string; courseOptions: { id: string; title: string }[]; courseOptionsError: boolean; initialChapters: Course["chapters"]; initialAssessments: BuilderAssessments; initialIsPublished: Course["isPublished"] }
);
type FormErrors = Partial<Record<keyof CourseFormValues, string>>;
type CoursePreview = CourseFormValues & { chapters?: Course["chapters"]; materials?: MaterialDrafts; isPublished?: Course["isPublished"]; quizzes?: InstructorQuizDraft[]; assignments?: AssignmentDrafts };

const FIELDS = [
  ["code", "Course Code"],
  ["title", "Course Title"],
  ["description", "Description"],
  ["thumbnailUrl", "Thumbnail URL"],
  ["category", "Category"],
  ["level", "Level"],
] as const;
const LEVELS: Course["level"][] = ["Beginner", "Intermediate", "Advanced"];
const LEAVE_MESSAGE = "You have unsaved changes. Are you sure you want to leave this page?";
const CONTROL_STYLE = "w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function cloneChapters(chapters: Course["chapters"]): Course["chapters"] {
  return chapters.map((chapter) => ({
    ...chapter,
    lessons: chapter.lessons.map((lesson) => ({ ...lesson })),
  }));
}

function validate(values: CourseFormValues): FormErrors {
  const errors: FormErrors = {};
  if (!values.code.trim() || values.code.trim().length > 50) errors.code = "Enter a course code of up to 50 characters.";
  if (!values.title.trim() || values.title.trim().length > 255) errors.title = "Enter a course title of up to 255 characters.";
  if (!values.category.trim() || values.category.trim().length > 100) errors.category = "Enter a category of up to 100 characters.";
  if (!LEVELS.includes(values.level)) errors.level = "Select a valid level.";
  if (values.thumbnailUrl.trim()) {
    try {
      const url = new URL(values.thumbnailUrl.trim());
      if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    } catch {
      errors.thumbnailUrl = "Enter a valid HTTP or HTTPS URL, or leave it empty.";
    }
  }
  return errors;
}

export function CourseForm(props: CourseFormProps) {
  const { mode } = props;
  const [initialValues, setSavedValues] = React.useState(props.initialValues);
  const [initialChapters, setSavedChapters] = React.useState(() => props.mode === "edit" ? props.initialChapters : []);
  const [journal] = React.useState(() => {
    const created = createBuilderJournal(initialChapters);
    if (props.mode === "edit") rememberAssessments(created, props.initialAssessments);
    return created;
  });
  const [initialIsPublished, setSavedPublication] = React.useState(props.mode === "edit" && props.initialIsPublished);
  const initialMaterials = React.useMemo(() => hydrateMaterials(initialChapters), [initialChapters]);
  const router = useRouter();
  const [values, setValues] = React.useState<CourseFormValues>(() => ({ ...initialValues }));
  const [isPublished, setIsPublished] = React.useState<Course["isPublished"]>(initialIsPublished);
  const [chapters, setChapters] = React.useState(() => cloneChapters(initialChapters));
  const [materials, setMaterials] = React.useState(() => hydrateMaterials(initialChapters));
  const [savedQuizzes, setSavedQuizzes] = React.useState<InstructorQuizDraft[]>(() => props.mode === "edit" ? props.initialAssessments.quizzes : []);
  const [savedAssignments, setSavedAssignments] = React.useState<AssignmentDrafts>(() => props.mode === "edit" ? props.initialAssessments.assignments : {});
  const [quizzes, setQuizzes] = React.useState(() => savedQuizzes.map(cloneQuizDraft));
  const [assignments, setAssignments] = React.useState(savedAssignments);
  const [assignmentEditorDirty, setAssignmentEditorDirty] = React.useState(false);
  const [editingQuiz, setEditingQuiz] = React.useState<InstructorQuizDraft | null>(null);
  const [quizEditorDirty, setQuizEditorDirty] = React.useState(false);
  const [pendingQuizRemoval, setPendingQuizRemoval] = React.useState<InstructorQuizDraft | null>(null);
  const [errors, setErrors] = React.useState<FormErrors>({});
  const [curriculumErrors, setCurriculumErrors] = React.useState<Record<string, string>>({});
  const [preview, setPreview] = React.useState<CoursePreview | null>(null);
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);
  const [isResetPending, setIsResetPending] = React.useState(false);
  const [isReady, setIsReady] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState("");
  const [savedMessage, setSavedMessage] = React.useState("");
  const [createdDraftId, setCreatedDraftId] = React.useState("");
  const [requiresReloadToReset, setRequiresReloadToReset] = React.useState(false);
  const [assessmentSavePending, setAssessmentSavePending] = React.useState(false);
  const [saveProgress, setSaveProgress] = React.useState<string[]>([]);
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const stayRef = React.useRef<HTMLButtonElement>(null);
  const resetDialogRef = React.useRef<HTMLDialogElement>(null);
  const keepEditingRef = React.useRef<HTMLButtonElement>(null);
  const resetButtonRef = React.useRef<HTMLButtonElement>(null);
  const quizTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const quizRemoveDialogRef = React.useRef<HTMLDialogElement>(null);
  const keepQuizRef = React.useRef<HTMLButtonElement>(null);
  const allowLeaveRef = React.useRef(false);
  const isDirty = FIELDS.some(([name]) => values[name] !== initialValues[name]) || isPublished !== initialIsPublished ||
    (mode === "edit" && (JSON.stringify(assignments) !== JSON.stringify(savedAssignments) || assignmentEditorDirty ||
      JSON.stringify(quizzes) !== JSON.stringify(savedQuizzes) || quizEditorDirty ||
      JSON.stringify(curriculumFields(chapters)) !== JSON.stringify(curriculumFields(initialChapters)) ||
      !materialDraftsEqual(materials, initialMaterials)));

  React.useEffect(() => setIsReady(true), []);

  const requestNavigation = React.useCallback((href: string) => {
    if (isDirty) setPendingHref(href);
    else router.push(href);
  }, [isDirty, router]);

  React.useEffect(() => {
    if (pendingHref) {
      dialogRef.current?.showModal();
      stayRef.current?.focus();
    } else {
      dialogRef.current?.close();
    }
  }, [pendingHref]);

  React.useEffect(() => {
    if (isResetPending) {
      if (!resetDialogRef.current?.open) resetDialogRef.current?.showModal();
      keepEditingRef.current?.focus();
    } else {
      resetDialogRef.current?.close();
    }
  }, [isResetPending]);

  React.useEffect(() => {
    if (pendingQuizRemoval) {
      if (!quizRemoveDialogRef.current?.open) quizRemoveDialogRef.current?.showModal();
      keepQuizRef.current?.focus();
    } else {
      quizRemoveDialogRef.current?.close();
    }
  }, [pendingQuizRemoval]);

  React.useEffect(() => {
    if (!isDirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (allowLeaveRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    // Guard ordinary link clicks only while this form is mounted and dirty.
    const guardLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return;
      event.preventDefault();
      event.stopPropagation();
      requestNavigation(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", guardLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", guardLink, true);
    };
  }, [isDirty, requestNavigation]);

  const changeMaterial = (lessonId: string, material: MaterialDraft) => {
    allowLeaveRef.current = false;
    setMaterials((previous) => ({ ...previous, [lessonId]: material }));
    const originalLesson = initialChapters.flatMap((chapter) => chapter.lessons).find((lesson) => lesson.id === lessonId);
    setChapters((previous) => previous.map((chapter) => ({
      ...chapter,
      lessons: chapter.lessons.map((lesson) => lesson.id === lessonId ? {
        ...lesson,
        type: getMaterialType(material) ?? originalLesson?.type ?? "text",
        contentUrl: getMaterialContentUrl(material),
      } : lesson),
    })));
    setPreview(null);
  };

  const reset = () => {
    setValues({ ...initialValues });
    setIsPublished(initialIsPublished);
    setChapters(cloneChapters(initialChapters));
    setMaterials(hydrateMaterials(initialChapters));
    setQuizzes(savedQuizzes.map(cloneQuizDraft));
    setAssignments(savedAssignments);
    setAssignmentEditorDirty(false);
    setEditingQuiz(null);
    setQuizEditorDirty(false);
    setErrors({});
    setCurriculumErrors({});
    setPreview(null);
  };
  const review = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaveError("");
    setSavedMessage("");
    const nextErrors = validate(values);
    for (const field of ["description", "thumbnailUrl"] as const) {
      if (mode === "edit" && initialValues[field] && !values[field].trim()) {
        nextErrors[field] = "The course API cannot clear this saved field. Enter a replacement value.";
      }
    }
    const nextCurriculumErrors: Record<string, string> = {};
    let invalidCurriculumField: string | undefined;
    if (mode === "edit") {
      for (const chapter of chapters) {
        if (!chapter.title.trim()) {
          nextCurriculumErrors[chapter.id] = "Enter a chapter title.";
          invalidCurriculumField ??= `curriculum-chapter-${chapter.id}`;
        }
        for (const lesson of chapter.lessons) {
          if (!lesson.title.trim()) {
            nextCurriculumErrors[lesson.id] = "Enter a lesson title.";
            invalidCurriculumField ??= `curriculum-lesson-${lesson.id}`;
          }
        }
      }
    }
    setErrors(nextErrors);
    setCurriculumErrors(nextCurriculumErrors);
    const invalidField = FIELDS.find(([name]) => nextErrors[name]);
    if (invalidField) {
      document.getElementById(`course-${invalidField[0]}`)?.focus();
      return;
    }
    if (invalidCurriculumField) {
      document.getElementById(invalidCurriculumField)?.focus();
      return;
    }
    setPreview({ ...values, isPublished, ...(mode === "edit" ? {
      chapters: cloneChapters(chapters),
      materials: Object.fromEntries(Object.entries(materials).map(([id, material]) => [id, { ...material }])),
      quizzes: quizzes.map(cloneQuizDraft),
      assignments: Object.fromEntries(Object.entries(assignments).map(([id, draft]) => [id, { ...draft }])),
    } : {}) });
  };

  const persistPreview = async () => {
    if (!preview || saving) return;
    const metadata = {
      code: preview.code.trim().toUpperCase(),
      title: preview.title.trim(),
      description: preview.description.trim(),
      thumbnailUrl: preview.thumbnailUrl.trim(),
      category: preview.category.trim(),
      level: preview.level,
    };
    setSaving(true);
    setSaveError("");
    setSavedMessage("");
    if (!requiresReloadToReset) setSaveProgress([]);
    let currentStep = "Course information";
    const step: SaveStep = async (label, request) => {
      currentStep = label;
      const result = await request();
      setSaveProgress((previous) => [...previous, label]);
      return result;
    };
    try {
      const structureChanged = preview.chapters && (
        requiresReloadToReset ||
        JSON.stringify(curriculumFields(preview.chapters)) !== JSON.stringify(curriculumFields(initialChapters))
      );
      const metadataChanged = mode === "create" || FIELDS.some(([field]) => metadata[field] !== initialValues[field]) ||
        preview.isPublished !== initialIsPublished;
      const requestedQuizzes = preview.quizzes ?? [];
      const validQuizzes = savedQuizDrafts(requestedQuizzes).flatMap((quiz) => {
        if (!Object.keys(validateQuizDraft(quiz)).length) return [quiz];
        const saved = savedQuizzes.find(({ id }) => id === quiz.id);
        return saved ? [saved] : [];
      });
      const nextAssignments = preview.assignments ?? {};
      const assessmentsChanged = assessmentSavePending || JSON.stringify(validQuizzes) !== JSON.stringify(savedQuizzes) ||
        JSON.stringify(nextAssignments) !== JSON.stringify(savedAssignments);
      const persistMetadata = () => step("Course information and publication status saved", async () => {
        const saved = await saveCourse({ ...metadata, isPublished: Boolean(preview.isPublished) },
          props.mode === "edit" ? props.courseId : undefined);
        const confirmed = {
          code: saved.code, title: saved.title, description: saved.description ?? "",
          thumbnailUrl: saved.thumbnail_url ?? "", category: saved.category, level: saved.level,
        };
        setValues(confirmed);
        setSavedValues(confirmed);
        setSavedPublication(saved.is_published);
        return saved;
      });
      if (props.mode === "create") {
        const saved = await persistMetadata();
        if (saved.is_published) {
          allowLeaveRef.current = true;
          router.replace(`/instructor/courses/${saved.id}/edit`);
        } else {
          setCreatedDraftId(saved.id);
          setPreview(null);
        }
        return;
      }
      const publishingFirst = (structureChanged || assessmentsChanged) && !initialIsPublished && preview.isPublished;
      if (publishingFirst) await persistMetadata();
      if (structureChanged && preview.chapters) {
        currentStep = "Load the saved curriculum";
        setRequiresReloadToReset(true);
        await saveCurriculum(props.courseId, preview.chapters, journal, step);
        const previousLessons = new Map(initialChapters.flatMap((chapter) => chapter.lessons.map((lesson) => [lesson.id, lesson])));
        setSavedChapters(preview.chapters.map((chapter) => ({
          ...chapter,
          lessons: chapter.lessons.map((lesson) => ({
            ...lesson, type: previousLessons.get(lesson.id)?.type ?? "text", contentUrl: previousLessons.get(lesson.id)?.contentUrl,
          })),
        })));
        setRequiresReloadToReset(false);
      }
      if (assessmentsChanged && preview.chapters) {
        currentStep = "Load saved quizzes and assignments";
        setRequiresReloadToReset(true);
        setAssessmentSavePending(true);
        await saveBuilderAssessments(props.courseId, preview.chapters, validQuizzes, nextAssignments, journal, step);
        setSavedQuizzes(validQuizzes);
        setSavedAssignments(nextAssignments);
        setAssessmentSavePending(false);
        setRequiresReloadToReset(false);
      }
      if (metadataChanged && !publishingFirst) await persistMetadata();
      const localOnly = [
        !materialDraftsEqual(preview.materials ?? {}, initialMaterials) ? "learning materials" : "",
        requestedQuizzes.some(({ placement }) => placement.kind !== "lesson") ? "course and chapter quizzes" : "",
        requestedQuizzes.some(({ placement, settings, defaultPoints }) => placement.kind === "lesson" &&
          (settings.availableFrom || settings.availableUntil || settings.gradingMethod !== "highest" || defaultPoints)) ? "quiz availability, grading method or default points" : "",
        savedQuizDrafts(requestedQuizzes).some((quiz) => Object.keys(validateQuizDraft(quiz)).length &&
          JSON.stringify(savedQuizzes.find(({ id }) => id === quiz.id)) !== JSON.stringify(quiz)) ? "incomplete lesson quizzes" : "",
      ].filter(Boolean);
      const saved = structureChanged || assessmentsChanged || metadataChanged;
      setSavedMessage([
        saved ? "Supported course changes saved." : "No supported changes to save.",
        localOnly.length ? `Local drafts: ${localOnly.join(", ")}.` : "",
        !preview.isPublished ? "Draft course details are unavailable after reloading." : "",
      ].filter(Boolean).join(" "));
      setPreview(null);
    } catch (err) {
      setSaveError(`Save stopped during “${currentStep}”. ${err instanceof Error ? err.message : "Try again to continue."}`);
    } finally {
      setSaving(false);
    }
  };

  const publishCreatedDraft = async () => {
    if (!createdDraftId || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await setCoursePublication(createdDraftId, true);
      allowLeaveRef.current = true;
      router.replace(`/instructor/courses/${createdDraftId}/edit`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Unable to publish course.");
    } finally {
      setSaving(false);
    }
  };

  const openedQuiz = React.useRef<InstructorQuizDraft | null>(null);
  const leavingQuiz = React.useRef(false);
  React.useEffect(() => {
    function syncView() {
      const url = new URL(location.href);
      const id = url.searchParams.get("quiz");
      const draft = quizzes.find(item => item.id === id) ?? (openedQuiz.current?.id === id ? openedQuiz.current : null);
      const quiz = draft?.placement.kind === "lesson" ? draft : null;
      if (!id && editingQuiz && quizEditorDirty && !leavingQuiz.current && !window.confirm("Leave and discard unsaved changes?")) {
        history.forward();
        return;
      }
      leavingQuiz.current = false;
      if (id && !quiz) {
        url.searchParams.delete("quiz");
        history.replaceState(null, "", url);
      }
      setEditingQuiz(quiz);
      if (!quiz) requestAnimationFrame(() => quizTriggerRef.current?.focus());
    }
    window.addEventListener("popstate", syncView);
    return () => window.removeEventListener("popstate", syncView);
  }, [editingQuiz, quizEditorDirty, quizzes]);
  React.useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has("quiz")) {
      url.searchParams.delete("quiz");
      history.replaceState(null, "", url);
    }
  }, []);

  const restoreQuizFocus = () => {
    if (quizTriggerRef.current?.isConnected) quizTriggerRef.current.focus();
    else document.getElementById("course-title")?.focus();
  };
  const closeQuizEditor = () => {
    history.back();
    leavingQuiz.current = true;
    setQuizEditorDirty(false);
    requestAnimationFrame(restoreQuizFocus);
  };
  const openQuizEditor = (quiz: InstructorQuizDraft, trigger: HTMLButtonElement) => {
    quizTriggerRef.current = trigger;
    const url = new URL(location.href);
    url.searchParams.set("quiz", quiz.id);
    history.pushState(null, "", url);
    openedQuiz.current = quiz;
    setEditingQuiz(cloneQuizDraft(quiz));
    window.scrollTo(0, 0);
  };
  const saveQuiz = (draft: InstructorQuizDraft) => {
    allowLeaveRef.current = false;
    setQuizzes((previous) => previous.some((quiz) => quiz.id === draft.id)
      ? previous.map((quiz) => quiz.id === draft.id ? cloneQuizDraft(draft) : quiz)
      : [...previous, cloneQuizDraft(draft)]);
    setPreview(null);
  };
  const renderQuizzes = (placement: QuizPlacement) => {
    const limit = props.mode === "edit" && placement.kind === "lesson" ? props.initialAssessments.quizLimits[placement.lessonId] : undefined;
    if (limit) return <p className="rounded-lg border border-border p-4 text-sm">{limit.titles.join(", ")}. {limit.message}</p>;
    return <QuizPlacementSection
      placement={placement}
      quizzes={quizzes}
      disabled={!isReady}
      onAdd={(target, trigger) => {
        if (props.mode === "edit" && target.kind === "lesson") openQuizEditor(createQuizDraft(props.courseId, target), trigger);
      }}
      onEdit={openQuizEditor}
      onRemove={(quiz, trigger) => { quizTriggerRef.current = trigger; setPendingQuizRemoval(quiz); }}
    />;
  };

  return (
    <div data-component="CourseForm" className="course-form__container_01 min-h-screen bg-background pb-16">
      {editingQuiz && (
          <QuizEditor key={editingQuiz.id} initialValue={editingQuiz}
            placementLabel={describeQuizPlacement(editingQuiz.placement, values.title, chapters)}
            onDirtyChange={setQuizEditorDirty}
            onCheckpoint={saveQuiz}
            onClose={closeQuizEditor}
            onApply={(draft) => {
              saveQuiz(draft);
              closeQuizEditor();
            }} />
        )}
      <div hidden={Boolean(editingQuiz)} className="course-form__content_01 mx-auto max-w-7xl space-y-8 px-4 pt-6 sm:px-6 lg:px-8">
        <div className="course-form__header_01 space-y-2">
          <h1 className="course-form__title_01 font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {mode === "edit" ? "Edit Course" : "Create Course"}
          </h1>
          {mode === "edit" && <p className="course-form__notice_01 text-sm text-muted-foreground">
            Save Course Changes saves chapters, lessons, lesson quizzes and file assignments with rubrics.
          </p>}
          {savedMessage && <p role="status" className="text-sm">{savedMessage}</p>}
          {!!saveProgress.length && <ul aria-label="Confirmed saves" className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {saveProgress.map((label, index) => <li key={index}>{label}</li>)}
          </ul>}
        </div>

        {createdDraftId ? (
          <Card><CardContent className="space-y-3 p-6">
            <p role="status">Draft course created.</p>
            <p className="text-sm text-muted-foreground">Drafts are hidden by the course API. Publish this course to open its editor.</p>
            <p className="break-all font-mono text-xs">{createdDraftId}</p>
            {saveError && <p role="alert" className="text-destructive">{saveError}</p>}
            <div className="flex flex-wrap gap-3">
              <Button onClick={publishCreatedDraft} disabled={saving}>{saving ? "Publishing…" : "Publish and Manage"}</Button>
              <Button variant="outline" disabled={saving} onClick={() => requestNavigation("/instructor/courses")}>Back to Courses</Button>
            </div>
          </CardContent></Card>
        ) : <Card className="course-form__card_01 rounded-[15px]">
          <CardContent className="course-form__fields_01 p-6">
            {props.mode === "edit" && (
              <div className="course-form__selector_01 mb-6 space-y-2">
                <label htmlFor="course-selector" className="course-form__label_01 text-sm font-medium">Select a Course</label>
                <select id="course-selector" value={props.courseId} disabled={!isReady || saving} className={cn("course-form__select_01", CONTROL_STYLE)}
                  onChange={(event) => requestNavigation(`/instructor/courses/${event.target.value}/edit`)}>
                  <option value={props.courseId}>{initialValues.title}</option>
                  {props.courseOptions.filter((course) => course.id !== props.courseId).map((course) => <option key={course.id} value={course.id}>{course.title}</option>)}
                </select>
                {props.courseOptionsError && <p role="status" className="text-sm text-muted-foreground">Other courses could not be loaded. Open Your Courses to retry.</p>}
              </div>
            )}
            <form onSubmit={review} noValidate>
              <fieldset disabled={saving} className="course-form__form_01 space-y-6">
              {mode === "edit" && (
                <h2 className="course-form__section-title_01 font-display text-xl font-bold">Course Information</h2>
              )}
              <div className="course-form__grid_01 grid grid-cols-1 gap-6 md:grid-cols-2">
                {FIELDS.map(([name, label]) => {
                  const inputProps = {
                    id: `course-${name}`,
                    name,
                    value: values[name],
                    disabled: !isReady,
                    required: name === "title" || name === "code" || name === "category",
                    "aria-invalid": Boolean(errors[name]),
                    "aria-describedby": errors[name] ? `course-${name}-error` : undefined,
                    className: cn("course-form__control_01", CONTROL_STYLE, name !== "description" && "h-11", errors[name] && "border-destructive"),
                    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
                      allowLeaveRef.current = false;
                      setValues((previous) => ({ ...previous, [name]: event.target.value }));
                      setErrors((previous) => ({ ...previous, [name]: undefined }));
                      setPreview(null);
                    },
                  };
                  return (
                    <div key={name} className={cn("course-form__field_01 space-y-2", name === "description" && "md:col-span-2")}>
                      <label htmlFor={inputProps.id} className="course-form__label_01 block text-sm font-medium">
                        {label}{name === "thumbnailUrl" && " (optional)"}
                      </label>
                      {name === "description" ? <textarea {...inputProps} rows={4} /> : name === "level" ? (
                        <select {...inputProps}>{LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}</select>
                      ) : <Input {...inputProps} type={name === "thumbnailUrl" ? "url" : "text"} />}
                      {errors[name] && <p id={`course-${name}-error`} role="alert" className="course-form__error_01 text-sm text-destructive">{errors[name]}</p>}
                    </div>
                  );
                })}
              </div>
              <section aria-labelledby="course-publication-title" className="course-form__publication_01 space-y-3 rounded-[15px] border border-border p-4">
                  <div className="course-form__publication-heading_01 flex flex-wrap items-center justify-between gap-2">
                    <h2 id="course-publication-title" className="course-form__publication-title_01 font-display text-lg font-bold">Publication Status</h2>
                    <Badge variant="outline" className={cn("course-form__publication-status_01 whitespace-nowrap", isPublished
                      ? "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-red-600/20 bg-red-500/10 text-red-700 dark:text-red-300")}>{isPublished ? "Published" : "Draft"}</Badge>
                  </div>
                  <label htmlFor="course-is-published" className="course-form__publication-toggle_01 flex w-fit cursor-pointer items-center gap-3">
                    <input id="course-is-published" type="checkbox" role="switch" checked={isPublished} disabled={!isReady}
                      aria-describedby="course-publication-notice"
                      onChange={(event) => {
                        allowLeaveRef.current = false;
                        if (event.target.checked) {
                          const incomplete = quizzes.find((quiz) => quiz.placement.kind === "lesson" &&
                            Object.keys(validateQuizDraft(quiz, { includeLocalSettings: false })).length > 0);
                          if (incomplete) {
                            window.alert(`Complete “${incomplete.title || "Untitled quiz"}” before publishing the course.`);
                            return;
                          }
                        }
                        setIsPublished(event.target.checked);
                        setPreview(null);
                      }} className="course-form__publication-input_01 peer sr-only" />
                    <span aria-hidden="true" className="course-form__publication-track_01 inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border bg-muted p-0.5 transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-disabled:opacity-50">
                      <span className={cn("course-form__publication-thumb_01 block h-4 w-4 rounded-full bg-primary-foreground shadow-sm transition-transform", isPublished ? "translate-x-5" : "translate-x-0")} />
                    </span>
                    <span className="course-form__publication-label_01 text-sm font-medium">Publish this course</span>
                  </label>
                  <p id="course-publication-notice" className="course-form__publication-notice_01 text-xs text-muted-foreground">
                    Draft courses are hidden from the course list and editor after reloading.
                  </p>
              </section>
              {mode === "edit" && (
                renderQuizzes({ kind: "course" })
              )}
              {mode === "edit" && (
                <CurriculumBuilder
                  chapters={chapters}
                  materials={materials}
                  getSavedLessonId={(id) => {
                    const savedId = serverId(journal, id);
                    return journal.known.has(savedId) ? savedId : undefined;
                  }}
                  onMaterialChange={changeMaterial}
                  quizzes={quizzes}
                  renderQuizzes={renderQuizzes}
                  assignments={assignments}
                  onAssignmentDirtyChange={setAssignmentEditorDirty}
                  onAssignmentChange={(lessonId, draft) => {
                    allowLeaveRef.current = false;
                    setAssignments((previous) => {
                      const next = { ...previous };
                      if (draft) next[lessonId] = draft;
                      else delete next[lessonId];
                      return next;
                    });
                    setPreview(null);
                  }}
                  errors={curriculumErrors}
                  disabled={!isReady}
                  onChange={(nextChapters) => {
                    allowLeaveRef.current = false;
                    setChapters(nextChapters);
                    setMaterials((previous) => pruneMaterials(previous, nextChapters));
                    setQuizzes((previous) => pruneQuizDrafts(previous, nextChapters));
                    setAssignments((previous) => pruneAssignmentDrafts(previous, nextChapters));
                    setCurriculumErrors({});
                    setPreview(null);
                  }}
                />
              )}
              <div className="course-form__actions_01 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Button type="submit" disabled={!isReady}>{mode === "edit" ? "Review Changes" : "Preview Course"}</Button>
                <Button ref={resetButtonRef} type="button" variant="outline" disabled={!isReady} onClick={() => {
                  if (isDirty) setIsResetPending(true);
                  else reset();
                }}>Reset</Button>
                <Button type="button" variant="ghost" disabled={!isReady} onClick={() => requestNavigation("/instructor/courses")}>Cancel / Back to Courses</Button>
                {isDirty && <Badge variant="outline" className="course-form__dirty_01 self-center">Unsaved changes</Badge>}
              </div>
              </fieldset>
            </form>
          </CardContent>
        </Card>}

        {preview && (
          <Card className="course-form__preview_01 rounded-[15px]" aria-live="polite">
            <CardHeader className="course-form__preview-header_01 space-y-3">
              <h2 className="course-form__preview-title_01 font-display text-xl font-bold">{mode === "edit" ? "Course Preview" : "Course Metadata Preview"}</h2>
              <Badge variant="outline" className="course-form__preview-badge_01 self-start">Preview only — not saved</Badge>
            </CardHeader>
            <CardContent className="course-form__preview-body_01">
              <dl className="course-form__preview-fields_01 space-y-4">
                {FIELDS.map(([name, label]) => (
                  <div key={name} className="course-form__preview-field_01 space-y-1">
                    <dt className="course-form__preview-label_01 text-sm font-medium">{label}</dt>
                    <dd className="course-form__preview-value_01 whitespace-pre-wrap break-words text-sm text-muted-foreground">{preview[name] || "Not provided"}</dd>
                  </div>
                ))}
                {typeof preview.isPublished === "boolean" && (
                  <div className="course-form__preview-publication_01 space-y-1">
                    <dt className="course-form__preview-label_01 text-sm font-medium">Publication Status</dt>
                    <dd className="course-form__preview-value_01">
                      <Badge variant="outline" className={cn("course-form__preview-status_01 whitespace-nowrap", preview.isPublished
                        ? "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-red-600/20 bg-red-500/10 text-red-700 dark:text-red-300")}>{preview.isPublished ? "Published" : "Draft"}</Badge>
                    </dd>
                  </div>
                )}
              </dl>
              {preview.quizzes && preview.quizzes.length > 0 && (
                <section aria-labelledby="course-quizzes-preview-title" className="course-form__quiz-preview_01 mt-6 space-y-3">
                  <h3 id="course-quizzes-preview-title" className="course-form__section-title_03 font-display text-lg font-bold">Quiz Drafts</h3>
                  <p className="course-form__quiz-notice_01 text-xs text-muted-foreground">Lesson quizzes save with supported settings and valid questions. Course and chapter quizzes remain local.</p>
                  <ul className="course-form__quiz-list_01 space-y-2">
                    {preview.quizzes.map((quiz) => (
                      <li key={quiz.id} className="course-form__quiz-summary_01 space-y-1 rounded-lg border border-border p-3 text-sm">
                        <p className="course-form__quiz-title_01 break-words font-semibold">{quiz.title}</p>
                        <p className="course-form__quiz-placement_01 break-words text-muted-foreground">{describeQuizPlacement(quiz.placement, preview.title, preview.chapters ?? [])}</p>
                        <p className="course-form__quiz-count_01 text-muted-foreground">{quiz.questions.length} {quiz.questions.length === 1 ? "question" : "questions"}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {preview.chapters && (
                <section className="course-form__curriculum-preview_01 mt-6 space-y-4" aria-labelledby="curriculum-preview-title">
                  <h3 id="curriculum-preview-title" className="course-form__section-title_02 font-display text-lg font-bold">Course Curriculum</h3>
                  {preview.chapters.length === 0 ? (
                    <p className="course-form__empty_01 text-sm text-muted-foreground">No chapters added yet.</p>
                  ) : (
                    <ol className="course-form__preview-chapters_01 space-y-4">
                      {preview.chapters.map((chapter) => (
                        <li key={chapter.id} className="course-form__preview-chapter_01 space-y-3 rounded-lg border border-border p-4">
                          <h4 className="course-form__chapter-title_01 break-words font-medium">{chapter.order}. {chapter.title}</h4>
                          {chapter.lessons.length === 0 ? (
                            <p className="course-form__empty_02 text-sm text-muted-foreground">No lessons added yet.</p>
                          ) : (
                            <ol className="course-form__preview-lessons_01 space-y-2 pl-4">
                              {chapter.lessons.map((lesson) => {
                                const material = preview.materials?.[lesson.id] ?? EMPTY_MATERIAL;
                                return (
                                  <li key={lesson.id} className="course-form__preview-lesson_01 space-y-2 rounded-lg bg-muted/30 p-3 text-sm">
                                    <div className="course-form__lesson-heading_01 flex flex-wrap items-center justify-between gap-2">
                                      <span className="course-form__lesson-title_01 min-w-0 break-words">{chapter.order}.{lesson.order} {lesson.title}</span>
                                      {hasMaterialContent(material) && <Badge variant="outline" className="course-form__lesson-type_01 capitalize">{getMaterialType(material) ?? "Local draft"}</Badge>}
                                    </div>
                                    {preview.assignments?.[lesson.id] && (
                                      <p className="course-form__assignment-preview_01 break-words text-sm">
                                        File assignment: {preview.assignments[lesson.id].title} · {preview.assignments[lesson.id].totalPoints} points · {preview.assignments[lesson.id].rubrics?.length ?? 0} rubric criteria
                                      </p>
                                    )}
                                    {!hasMaterialContent(material) ? (
                                      null
                                    ) : material.method === "upload" && material.file ? (
                                      <div className="course-form__material-file_01 space-y-1">
                                        <p className="course-form__material-name_01 break-all">{material.file.name}</p>
                                        <p className="course-form__material-size_01 text-muted-foreground">{formatFileSize(material.file.size)} ({material.file.size.toLocaleString()} bytes)</p>
                                        <Badge variant="outline" className="course-form__local-state_01">Selected locally — not uploaded</Badge>
                                      </div>
                                    ) : material.method === "url" ? (
                                      <div className="course-form__material-url_01 space-y-1">
                                        <a href={getMaterialContentUrl(material)} target="_blank" rel="noopener noreferrer" className="course-form__material-link_01 break-all text-primary underline">{material.url.trim()}</a>
                                        <p className="course-form__material-notice_01 text-xs text-muted-foreground">Remote URL not verified.</p>
                                      </div>
                                    ) : material.method === "text" ? (
                                      <p className="course-form__material-text_01 whitespace-pre-wrap break-words text-muted-foreground">{material.text}</p>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ol>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              )}
            </CardContent>
            <CardContent className="space-y-3">
              {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
              <Button onClick={persistPreview} disabled={saving}>
                {saving ? "Saving…" : mode === "create" ? "Create Course" : "Save Course Changes"}
              </Button>
            </CardContent>
          </Card>
        )}

        {props.mode === "edit" && (
          <CourseDeletion courseId={props.courseId} courseTitle={initialValues.title}
            deleteCourse={deleteInstructorCourse}
            hasUnsavedChanges={isDirty} disabled={!isReady || saving}
            onDeleted={() => {
              allowLeaveRef.current = true;
              reset();
              router.replace("/instructor/courses");
              router.refresh();
            }} />
        )}

        <dialog ref={quizRemoveDialogRef} aria-labelledby="course-remove-quiz-title" aria-describedby="course-remove-quiz-message"
          onCancel={(event) => { event.preventDefault(); setPendingQuizRemoval(null); }}
          onClose={restoreQuizFocus}
          className="course-form__dialog_03 w-[calc(100%_-_2rem)] max-w-md rounded-[15px] border border-border bg-card p-6 text-card-foreground shadow-lg backdrop:bg-black/50">
          <h2 id="course-remove-quiz-title" className="course-form__dialog-title_03 font-display text-xl font-bold">Remove this quiz?</h2>
          <p id="course-remove-quiz-message" className="course-form__dialog-message_03 mt-3 break-words text-sm text-muted-foreground">
            Removing {pendingQuizRemoval?.title} takes it out of this draft. Saving the course deletes a previously saved quiz and its questions and submissions.
          </p>
          <div className="course-form__dialog-actions_03 mt-6 flex flex-col gap-3 sm:flex-row">
            <Button ref={keepQuizRef} type="button" variant="outline" onClick={() => setPendingQuizRemoval(null)}>Keep Quiz</Button>
            <Button type="button" variant="destructive" onClick={() => {
              setQuizzes((previous) => previous.filter((quiz) => quiz.id !== pendingQuizRemoval?.id));
              setPreview(null);
              setPendingQuizRemoval(null);
            }}>Remove Quiz</Button>
          </div>
        </dialog>

        <dialog ref={resetDialogRef} aria-labelledby="course-reset-title" aria-describedby="course-reset-message"
          onCancel={(event) => { event.preventDefault(); setIsResetPending(false); }}
          onClose={() => { setIsResetPending(false); resetButtonRef.current?.focus(); }}
          className="course-form__dialog_02 w-[calc(100%_-_2rem)] max-w-md rounded-[15px] border border-border bg-card p-6 text-card-foreground shadow-lg backdrop:bg-black/50">
          <h2 id="course-reset-title" className="course-form__dialog-title_02 font-display text-xl font-bold">Reset all changes?</h2>
          <p id="course-reset-message" className="course-form__dialog-message_02 mt-3 text-sm text-muted-foreground">
            This will discard all unsaved changes to the course information, chapters, lessons, learning materials, quizzes, and assignments. This action cannot be undone.
          </p>
          <div className="course-form__dialog-actions_02 mt-6 flex flex-col gap-3 sm:flex-row">
            <Button ref={keepEditingRef} type="button" variant="outline" onClick={() => setIsResetPending(false)}>Keep Editing</Button>
            <Button type="button" variant="destructive" onClick={() => {
              if (requiresReloadToReset) {
                allowLeaveRef.current = true;
                window.location.reload();
                return;
              }
              reset();
              setIsResetPending(false);
            }}>Reset Changes</Button>
          </div>
        </dialog>

      </div>
        <dialog ref={dialogRef} aria-labelledby="course-leave-title" aria-describedby="course-leave-message"
          onCancel={() => setPendingHref(null)}
          className="course-form__dialog_01 w-[calc(100%_-_2rem)] max-w-md rounded-[15px] border border-border bg-card p-6 text-card-foreground shadow-lg backdrop:bg-black/50">
          <h2 id="course-leave-title" className="course-form__dialog-title_01 font-display text-xl font-bold">Leave this page?</h2>
          <p id="course-leave-message" className="course-form__dialog-message_01 mt-3 text-sm text-muted-foreground">{LEAVE_MESSAGE}</p>
          <div className="course-form__dialog-actions_01 mt-6 flex flex-col gap-3 sm:flex-row">
            <Button ref={stayRef} type="button" variant="outline" onClick={() => setPendingHref(null)}>Stay on Page</Button>
            <Button type="button" variant="destructive" onClick={() => {
              if (!pendingHref) return;
              allowLeaveRef.current = true;
              reset();
              setPendingHref(null);
              router.push(pendingHref);
            }}>Leave Without Saving</Button>
          </div>
        </dialog>
    </div>
  );
}
