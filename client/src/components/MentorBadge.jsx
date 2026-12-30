import { useId } from 'react';

const WHAT_IT_MEANS = 'beat always giving the most common answer, by more than chance would usually explain, over 100 or more Blind Replay calls';

/**
 * A label only. Tap, click or Enter shows what it means. `plain` is for places that already say it
 * in visible text, or where a button cannot go (inside a link).
 */
export default function MentorBadge({ plain }) {
  const id = useId();
  if (plain) return <span className="mentor-badge">Mentor</span>;
  return (
    // The badge sits in clickable rows, which it must not open.
    <span onClick={(e) => e.stopPropagation()}>
      <button type="button" className="mentor-badge" popoverTarget={id}>Mentor</button>
      <span id={id} popover="auto" className="mentor-tip">Mentor: {WHAT_IT_MEANS}.</span>
    </span>
  );
}
