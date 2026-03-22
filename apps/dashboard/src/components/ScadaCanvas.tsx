import { useMemo } from 'react';
import ReactFlow, {
  Background,
  Controls,
  BackgroundVariant,
  Position,
  useNodesState,
} from 'reactflow';
import type { Node, Edge, NodeTypes, EdgeTypes } from 'reactflow';
import 'reactflow/dist/style.css';

import { useHeatingStore } from '../store/useHeatingStore';
import { RoomNode } from '../nodes/RoomNode';
import type { RoomNodeData } from '../nodes/RoomNode';
import { HeatPumpNode } from '../nodes/HeatPumpNode';
import type { HeatPumpNodeData } from '../nodes/HeatPumpNode';
import { OutdoorNode } from '../nodes/OutdoorNode';
import type { OutdoorNodeData } from '../nodes/OutdoorNode';
import { PipeEdge } from '../edges/PipeEdge';
import type { PipeEdgeData } from '../edges/PipeEdge';

// ── Custom type registrations ────────────────────────────────────────────────

const nodeTypes: NodeTypes = {
  room: RoomNode,
  heatpump: HeatPumpNode,
  outdoor: OutdoorNode,
};

const edgeTypes: EdgeTypes = {
  pipe: PipeEdge,
};

// ── Static node definitions (positions only — data is read from Zustand) ────

const MAX_KW = 4.5;

type AnyNodeData = RoomNodeData | HeatPumpNodeData | OutdoorNodeData;

const INITIAL_NODES: Node<AnyNodeData>[] = [
  {
    id: 'heatpump',
    type: 'heatpump',
    position: { x: 340, y: 200 },
    data: {} as HeatPumpNodeData,
    draggable: false,
  },
  {
    id: 'living_room',
    type: 'room',
    position: { x: 60, y: 60 },
    data: { roomId: 'living_room', label: 'Living Room' } satisfies RoomNodeData,
    draggable: false,
    targetPosition: Position.Right,
    sourcePosition: Position.Right,
  },
  {
    id: 'bathroom',
    type: 'room',
    position: { x: 60, y: 340 },
    data: { roomId: 'bathroom', label: 'Bathroom' } satisfies RoomNodeData,
    draggable: false,
    targetPosition: Position.Right,
    sourcePosition: Position.Right,
  },
  {
    id: 'bedroom',
    type: 'room',
    position: { x: 620, y: 60 },
    data: { roomId: 'bedroom', label: 'Bedroom' } satisfies RoomNodeData,
    draggable: false,
    targetPosition: Position.Left,
    sourcePosition: Position.Left,
  },
  {
    id: 'office',
    type: 'room',
    position: { x: 620, y: 340 },
    data: { roomId: 'office', label: 'Office' } satisfies RoomNodeData,
    draggable: false,
    targetPosition: Position.Left,
    sourcePosition: Position.Left,
  },
  {
    id: 'outdoor',
    type: 'outdoor',
    position: { x: 340, y: 460 },
    data: {} as OutdoorNodeData,
    draggable: false,
  },
];

// living_room / bathroom are on the LEFT → connect from heatpump's Left handle
// bedroom / office are on the RIGHT → connect from heatpump's Right handle
const ROOM_SIDE: Record<string, 'left' | 'right'> = {
  living_room: 'left',
  bathroom:    'left',
  bedroom:     'right',
  office:      'right',
};

const ROOM_IDS = ['living_room', 'bathroom', 'bedroom', 'office'] as const;

// ── Color helper (mirrors PipeEdge) ─────────────────────────────────────────

function heatColor(t: number): string {
  const c = Math.min(1, Math.max(0, t));
  const r = Math.round(c * 255);
  const g = Math.round(102 - c * 51);
  const b = Math.round(255 - c * 255);
  return `rgb(${r},${g},${b})`;
}

// ── Component ────────────────────────────────────────────────────────────────

export default function ScadaCanvas() {
  // Positions are fixed; useNodesState holds only layout state, not sensor data
  const [nodes] = useNodesState(INITIAL_NODES);

  const pump = useHeatingStore((s) => s.snapshot?.heatPumpState ?? null);

  const edges = useMemo((): Edge<PipeEdgeData>[] => {
    const running = pump?.running ?? false;
    const outputKW = pump?.outputKW ?? 0;
    const strokeColor = heatColor(outputKW / MAX_KW);
    const strokeWidth = running ? 6 : 2;

    return ROOM_IDS.map((roomId) => ({
      id: `hp-${roomId}`,
      source: 'heatpump',
      sourceHandle: ROOM_SIDE[roomId],   // 'left' | 'right' handle on HeatPumpNode
      target: roomId,
      type: 'pipe',
      animated: running,
      data: {} as PipeEdgeData,
      style: { stroke: strokeColor, strokeWidth },
    }));
  }, [pump?.running, pump?.outputKW]);

  return (
    <div style={{ width: '100%', height: '100%', background: '#060f1e' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          color="#1a2a3a"
          gap={20}
          size={1}
        />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
