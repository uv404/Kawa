import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  type ChartConfig,
} from "tonicode/ui";

const data = [
  { month: "Jan", open: 12, done: 8 },
  { month: "Feb", open: 9, done: 14 },
  { month: "Mar", open: 15, done: 11 },
];

const ranges = { month: "This month", quarter: "This quarter" };

const config = {
  open: { label: "Open", color: "var(--chart-1)" },
  done: { label: "Done", color: "var(--chart-2)" },
} satisfies ChartConfig;

function Row({ id }: { id: string }) {
  const sortable = useSortable({ id });
  return (
    <li
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className="flex items-center gap-2 rounded-md border bg-card px-2 py-1"
    >
      <button
        type="button"
        aria-label={`Move ${id}`}
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVerticalIcon className="size-4 text-muted-foreground" />
      </button>
      {id}
    </li>
  );
}

export default function Board() {
  const [range, setRange] = useState("quarter");
  const [items, setItems] = useState(["Triage", "Build", "Review"]);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setItems((list) =>
      arrayMove(list, list.indexOf(String(active.id)), list.indexOf(String(over.id))),
    );
  };

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <Select items={ranges} value={range} onValueChange={(value) => setRange(String(value))}>
        <SelectTrigger size="sm" aria-label="Range">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {Object.entries(ranges).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <DndContext collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={items} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-1">
            {items.map((id) => (
              <Row key={id} id={id} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <ChartContainer config={config} className="h-40 aspect-auto">
        <BarChart data={data}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="month" tickLine={false} axisLine={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar dataKey="open" fill="var(--color-open)" radius={4} />
          <Bar dataKey="done" fill="var(--color-done)" radius={4} />
        </BarChart>
      </ChartContainer>
    </div>
  );
}
