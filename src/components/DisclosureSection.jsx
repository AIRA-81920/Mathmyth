import { useId } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import AnimatedDisclosure from './AnimatedDisclosure.jsx';

// 知识页上的「折叠段」：标题本身就是按钮，点开才出现内容。
// 这类内容值得被发现，但不该一进页面就铺满一屏——所以默认收起。
// 两个页面共用同一个形态，用户学一次就够。
export default function DisclosureSection({ title, open, onToggle, children, className = 'method-section', id }) {
  const generated = useId();
  const controls = id ?? generated;
  return <section className={className}>
    <button type="button" className={`method-disclosure${open ? ' is-open' : ''}`}
      aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <span>{title}</span>
      {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
    </button>
    <AnimatedDisclosure open={open} id={controls}>{children}</AnimatedDisclosure>
  </section>;
}
