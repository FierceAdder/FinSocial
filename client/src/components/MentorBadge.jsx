const WHAT_IT_MEANS = 'beat always giving the most common answer, by more than luck, over 100 or more Blind Replay calls';

/** A label only. `reason` is the player's own numbers, where the API sends them. */
export default function MentorBadge({ reason }) {
  return <span className="mentor-badge" title={`Mentor: ${reason || WHAT_IT_MEANS}`}>Mentor</span>;
}
