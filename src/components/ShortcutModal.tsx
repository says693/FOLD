import { Modal } from '@/components/Modal';

const shortcutGroups = [
  {
    title: '全局导航',
    shortcuts: [
      { keys: 'Ctrl / ⌘ + K', description: '打开全局命令与搜索面板' },
      { keys: 'Ctrl / ⌘ + 1..6', description: '切换今日、学习、书架、卡片、复习和设置' },
      { keys: '?', description: '打开或关闭快捷键帮助' },
      { keys: 'Esc', description: '关闭弹窗' },
    ],
  },
  {
    title: '复习专注模式',
    shortcuts: [
      { keys: 'Ctrl / ⌘ + Enter', description: '提交作答或确认评级并排期' },
      { keys: '0–3', description: '选择 SM-2 评级' },
    ],
  },
  {
    title: '自由刷题',
    shortcuts: [
      { keys: 'Space', description: '显示参考答案' },
      { keys: '1', description: '已掌握' },
      { keys: '2', description: '再练一遍' },
    ],
  },
  {
    title: '引导学习',
    shortcuts: [
      { keys: '1', description: '我答对了' },
      { keys: '2', description: '我需要再练' },
      { keys: 'Ctrl / ⌘ + Enter', description: '提交或继续' },
    ],
  },
];

interface ShortcutModalProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutModal({ open, onClose }: ShortcutModalProps) {
  return (
    <Modal open={open} title="键盘快捷键" onClose={onClose}>
      {shortcutGroups.map(({ title, shortcuts }) => (
        <section key={title}>
          <h3>{title}</h3>
          <div className="shortcut-grid">
            {shortcuts.map(({ keys, description }) => (
              <div className="shortcut-row" key={keys}>
                <kbd>{keys}</kbd>
                <span>{description}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </Modal>
  );
}
