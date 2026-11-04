import CourseKnowledgeMap from "../../features/knowledge-map/CourseKnowledgeMap";

export default function CourseKnowledgeGraph(props: { initialCourseId?: string; onCourseChange?: (id: string) => void }) {
  return <CourseKnowledgeMap teacher {...props} />;
}
