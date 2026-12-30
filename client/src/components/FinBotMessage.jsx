import ReactMarkdown from 'react-markdown';
import { normalizeFinbotMarkdown } from '../utils/finbotMarkdown';

export default function FinBotMessage({ role, content }) {
  if (role === 'user') {
    return <div className="chatbot-msg user">{content}</div>;
  }

  const markdown = normalizeFinbotMarkdown(content);

  return (
    <div className="chatbot-msg bot">
      <div className="chatbot-markdown">
        {/* No raw HTML, and react-markdown drops script links. No images: loading one tells its host who is reading. */}
        <ReactMarkdown disallowedElements={['img']}>{markdown}</ReactMarkdown>
      </div>
    </div>
  );
}
