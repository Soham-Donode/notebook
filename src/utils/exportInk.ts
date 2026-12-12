import type { GState, jsPDF } from 'jspdf';
import type { InkElement } from '../types.ts';
import { inkColor, inkOutline, type Point } from './inkGeometry.ts';

export function drawVectorInk(
  doc: jsPDF,
  stroke: InkElement,
  origin: Point,
  unitsPerPixel: number,
  dark: boolean,
  GraphicsState: typeof GState
): void {
  const x = (stroke.x - origin.x) * unitsPerPixel;
  const y = (stroke.y - origin.y) * unitsPerPixel;
  const scaleX = stroke.width / stroke.sourceWidth * unitsPerPixel;
  const scaleY = stroke.height / stroke.sourceHeight * unitsPerPixel;
  doc.saveGraphicsState();
  try {
    if (stroke.style.opacity < 1) {
      // jsPDF writes a 1.3 header by default. PDF transparency requires 1.4.
      const pdf = doc as jsPDF & { __private__: { setPdfVersion(version: string): void } };
      pdf.__private__.setPdfVersion('1.4');
      doc.setGState(new GraphicsState({ opacity: stroke.style.opacity }));
    }
    doc.setFillColor(inkColor(stroke.style.color, dark));
    for (const ring of inkOutline(stroke.points, stroke.style, stroke.straight)) {
      doc.moveTo(x + ring[0].x * scaleX, y + ring[0].y * scaleY);
      for (let i = 1; i < ring.length; i++) {
        doc.lineTo(x + ring[i].x * scaleX, y + ring[i].y * scaleY);
      }
      doc.close();
    }
    // One fill keeps the highlighter's opacity uniform where a stroke overlaps itself.
    doc.fill();
  } finally {
    doc.restoreGraphicsState();
  }
}
