import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts";
import { useChannel, useRefresh } from "tonicode";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Empty,
  EmptyHeader,
  EmptyTitle,
  Input,
  Label,
  Skeleton,
  Spinner,
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  type ChartConfig,
} from "tonicode/ui";

import Overlays from "./Overlays";

const initialCards = [
  { id: "triage", title: "Triage", lane: "open" },
  { id: "build", title: "Build", lane: "open" },
  { id: "review", title: "Review", lane: "done" },
];
type Card = (typeof initialCards)[number];
const data = [
  { month: "Jan", open: 12, done: 8 },
  { month: "Feb", open: 9, done: 14 },
  { month: "Mar", open: 15, done: 11 },
];
const config = {
  open: { label: "Open", color: "var(--chart-1)" },
  done: { label: "Done", color: "var(--chart-2)" },
} satisfies ChartConfig;

function Row({ card, move }: { card: Card; move: () => void }) {
  const { setNodeRef, setActivatorNodeRef, transform, transition, attributes, listeners } =
    useSortable({ id: card.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className="flex items-center gap-2 rounded-md border bg-card p-2"
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Move ${card.title}`}
        className="touch-none"
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-4 text-muted-foreground" />
      </button>
      <span className="min-w-0 flex-1 truncate">{card.title}</span>
      <Button size="sm" variant="ghost" onClick={move}>
        {card.lane === "open" ? "Complete" : "Reopen"}
      </Button>
    </li>
  );
}

function Lane({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      data-over={isOver}
      className="flex min-w-0 flex-col gap-2 rounded-lg border p-2 data-[over=true]:border-primary"
    >
      <h3 className="font-medium">{id === "open" ? "Open" : "Done"}</h3>
      {children}
    </section>
  );
}

export default function Board({ call }: { call: (method: string) => Promise<unknown> }) {
  const { value: status, error: statusError } = useRefresh(() => call("status"), 30_000);
  const published = useChannel("status");
  const [cards, setCards] = useState(initialCards);
  const [filter, setFilter] = useState("");
  const [descending, setDescending] = useState(false);
  const [columnWidth, setColumnWidth] = useState(160);
  const [files, setFiles] = useState<string[]>([]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const moveCard = (id: string) =>
    setCards((current) =>
      current.map((card) =>
        card.id === id ? { ...card, lane: card.lane === "open" ? "done" : "open" } : card,
      ),
    );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const target = cards.find((card) => card.id === over.id);
    const lane = target?.lane ?? String(over.id);
    if (lane !== "open" && lane !== "done") return;
    setCards((current) => {
      const moved = current.map((card) => (card.id === active.id ? { ...card, lane } : card));
      return target
        ? arrayMove(
            moved,
            moved.findIndex((card) => card.id === active.id),
            moved.findIndex((card) => card.id === over.id),
          )
        : moved;
    });
  };
  const rows = cards
    .filter((card) => card.title.toLowerCase().includes(filter.toLowerCase()))
    .toSorted((left, right) =>
      descending ? right.title.localeCompare(left.title) : left.title.localeCompare(right.title),
    );

  return (
    <div className="@container flex min-w-0 flex-col gap-3 p-3 text-sm">
      <Overlays />
      <span role="status" className="text-xs text-muted-foreground">
        {statusError ??
          (status && published ? "Server and channel connected" : "Connecting to server?")}
      </span>
      <Tabs defaultValue="board">
        <div className="overflow-x-auto">
          <TabsList aria-label="Kitchen sink views">
            <TabsTrigger value="board">Board</TabsTrigger>
            <TabsTrigger value="table">Table</TabsTrigger>
            <TabsTrigger value="chart">Activity</TabsTrigger>
            <TabsTrigger value="states">States</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="board" className="pt-3">
          <p className="mb-2 text-xs text-muted-foreground">
            Drag a handle, or press Space then arrows and Space. Complete and Reopen move cards
            between columns.
          </p>
          <DndContext
            collisionDetection={closestCenter}
            sensors={sensors}
            modifiers={[restrictToWindowEdges]}
            onDragEnd={onDragEnd}
          >
            <div className="grid gap-2 @sm:grid-cols-2">
              {["open", "done"].map((lane) => {
                const items = cards.filter((card) => card.lane === lane);
                return (
                  <Lane key={lane} id={lane}>
                    <SortableContext
                      items={items.map((card) => card.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <ul className="flex min-h-20 flex-col gap-1">
                        {items.map((card) => (
                          <Row key={card.id} card={card} move={() => moveCard(card.id)} />
                        ))}
                      </ul>
                    </SortableContext>
                  </Lane>
                );
              })}
            </div>
          </DndContext>
        </TabsContent>
        <TabsContent value="table" className="pt-3">
          <div className="mb-3 flex flex-col gap-2">
            <Input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              aria-label="Filter tasks"
              placeholder="Filter tasks"
            />
            <Label>
              Task column width
              <input
                type="range"
                min={100}
                max={400}
                value={columnWidth}
                onChange={(event) => setColumnWidth(Number(event.target.value))}
                aria-label="Task column width"
              />
            </Label>
          </div>
          <Table style={{ width: columnWidth + 140, minWidth: columnWidth + 140 }}>
            <colgroup>
              <col style={{ width: columnWidth }} />
              <col style={{ width: 140 }} />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead aria-sort={descending ? "descending" : "ascending"}>
                  <Button variant="ghost" size="sm" onClick={() => setDescending(!descending)}>
                    Task {descending ? "?" : "?"}
                  </Button>
                </TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((card) => (
                <TableRow key={card.id}>
                  <TableCell>{card.title}</TableCell>
                  <TableCell>
                    <Badge>{card.lane}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No matching tasks</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : null}
        </TabsContent>
        <TabsContent value="chart" className="pt-3">
          <ChartContainer config={config} className="h-40 aspect-auto">
            <BarChart data={data}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="month" tickLine={false} axisLine={false} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="open" fill="var(--color-open)" radius={4} />
              <Bar dataKey="done" fill="var(--color-done)" radius={4} />
            </BarChart>
          </ChartContainer>
        </TabsContent>
        <TabsContent value="states" className="pt-3">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Spinner />
              <span>Loading tasks</span>
            </div>
            <Skeleton className="h-6" />
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No tasks yet</EmptyTitle>
              </EmptyHeader>
            </Empty>
            <Alert>
              <AlertTitle>Connector disconnected</AlertTitle>
              <AlertDescription>Connect the source to load tasks.</AlertDescription>
            </Alert>
            <Alert variant="error">
              <AlertTitle>Could not load tasks</AlertTitle>
              <AlertDescription>Retry after checking the connector.</AlertDescription>
            </Alert>
            <div
              className="rounded-lg border border-dashed p-3"
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes("Files")) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setFiles([...new Set(Array.from(event.dataTransfer.files, (file) => file.name))]);
              }}
            >
              Drop files to list their names. Files stay on this device.
              <ul>
                {files.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
