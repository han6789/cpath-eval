import CourseKnowledgeMap from "../features/knowledge-map/CourseKnowledgeMap";
import LegacyKnowledgeGraph from "./LegacyKnowledgeGraph";
import { useSearchParams } from "react-router-dom";

export default function Graph() {
  const [params] = useSearchParams();
  if (params.get("legacy") === "1" || (params.has("center") && !params.has("course"))) return <LegacyKnowledgeGraph />;
  return <CourseKnowledgeMap />;
}
