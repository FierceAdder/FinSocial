import ReactMarkdown from 'react-markdown';
import { normalizeFinbotMarkdown } from '../utils/finbotMarkdown';

// Anyone can make the bot repeat a link, so none is clickable: the text and where it points, as plain text.
function PlainLink({ href, children }) {
  const text = String(children);
  if (href === text || href === `mailto:${text}`) return text;
  return <>{children} ({href})</>;
}

export default function FinBotMessage({ role, content }) {
  if (role === 'user') {
    return <div className="chatbot-msg user">{content}</div>;
  }

  const markdown = normalizeFinbotMarkdown(content);

  return (
    <div className="chatbot-msg bot">
      <div className="chatbot-markdown">
        {/* No raw HTML. No images: loading one tells its host who is reading.
            Addresses are kept as written, since they are only ever shown as text. */}
        <ReactMarkdown disallowedElements={['img']} components={{ a: PlainLink }} urlTransform={(url) => url}>
          {markdown}
        </ReactMarkdown>
      </div>
    </div>
  );
}
