import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Presentation } from 'lucide-react';
import SlideStudio, { SlideStudioMode } from './SlideStudio';

export default function SlideMaker({
  text = '',
  title = '',
  files = [],
  initialMode,
}: {
  files?: File[];
  text?: string;
  title?: string;
  initialMode?: SlideStudioMode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-orange-200 hover:bg-orange-400/15 bg-orange-400/10 px-3 py-2"
      >
        <Presentation size={15} />
        生成 PPT
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[120]">
            <SlideStudio
              initialMode={initialMode || (files.length > 0 ? 'template' : 'free')}
              initialFiles={files}
              initialText={text}
              initialTitle={title}
              close={() => setOpen(false)}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

