/** An abstract course illustration. Its shapes do not encode learner progress. */
export default function CourseGrowthArt() {
  return <svg viewBox="0 0 440 330" fill="none" aria-hidden="true" className="course-growth-art">
    <path d="M42 277C119 277 116 53 216 53s67 224 180 224" stroke="#203d34" strokeWidth="2" strokeDasharray="5 7" />
    <path d="M38 247h91v58H38z" fill="#a5cedb" transform="rotate(-9 38 247)" />
    <path d="M292 125c0-58 42-91 91-91 0 58-33 91-91 91Z" fill="#d8edaa" />
    <path d="M292 125c-58 0-91-42-91-91 58 0 91 33 91 91Z" fill="#ffcf67" />
    <path d="M292 125v99" stroke="#203d34" strokeWidth="2" />
    <circle cx="154" cy="165" r="58" fill="#ff896f" />
    <path d="m140 143-22 22 22 22m28-44 22 22-22 22" stroke="#203d34" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M260 237h124v68H260z" fill="#d8edaa" />
    <path d="M260 237h124v68H260z" stroke="#203d34" strokeWidth="2" />
    <path d="M284 261h76m-76 15h45" stroke="#203d34" strokeWidth="2" />
    <circle cx="55" cy="85" r="20" fill="#ffcf67" />
    <path d="M55 75v20M45 85h20" stroke="#203d34" strokeWidth="2" />
    <path d="m366 170 6 15 16 1-12 10 4 16-14-9-14 9 4-16-12-10 16-1 6-15Z" fill="#a5cedb" stroke="#203d34" strokeWidth="1.5" />
    <circle cx="219" cy="287" r="6" fill="#203d34" />
    <circle cx="108" cy="40" r="4" fill="#ff896f" />
  </svg>;
}
