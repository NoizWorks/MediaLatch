/** Ordered finite chart coordinates; horizontal tangents keep each segment inside its endpoints. */
export function smoothPath(points, baselineY) {
  if (!points.length) return '';
  const bounded=points.map(([x,y])=>[x,Math.min(y,baselineY)]);
  let path=`M${bounded[0][0]} ${bounded[0][1]}`;
  for(let i=1;i<bounded.length;i++){
    const [x0,y0]=bounded[i-1],[x1,y1]=bounded[i],dx=x1-x0;
    path+=` C${x0+dx*.45} ${y0} ${x0+dx*.55} ${y1} ${x1} ${y1}`;
  }
  return path;
}
