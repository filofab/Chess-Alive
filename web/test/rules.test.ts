import { describe, expect, it } from "vitest";
import { makePgn } from "@chesscam/recorder";
import {
  describeMove,
  movesTextToUci,
  parsePgn,
  positionAfter,
  START_FEN,
  uciToMovesText,
  uciToSans
} from "../src/chess/rules";
import { moveSpeech, moveSteps, moveText } from "../src/game/notation";

describe("rules", () => {
  it("round-trips UCI and the recorder's move text", () => {
    const ucis = ["e2e4", "e7e5", "g1f3", "b8c6"];
    const text = uciToMovesText(START_FEN, ucis);
    expect(text).toContain("Nf3");
    expect(movesTextToUci(START_FEN, text)).toEqual(ucis);
    expect(uciToSans(START_FEN, ucis)).toEqual(["e4", "e5", "Nf3", "Nc6"]);
  });

  it("describes a simple move", () => {
    const m = describeMove(positionAfter(START_FEN, ["e2e4"]), "g8f6")!;
    expect(m.san).toBe("Nf6");
    expect(moveText(m)).toBe("Cavallo da g8 a f6");
    expect(moveSpeech(m)).toBe("Cavallo da gi 8 a effe 6");
  });

  it("describes castling, also given as king-takes-rook", () => {
    const pos = positionAfter(START_FEN, ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6"]);
    for (const uci of ["e1g1", "e1h1"]) {
      const m = describeMove(pos, uci)!;
      expect(m.uci).toBe("e1g1");
      expect(m.castle).toEqual({ side: "king", rookFrom: "h1", rookTo: "f1" });
      expect(moveText(m)).toBe("Arrocco corto");
      expect(moveSteps(m)).toHaveLength(2);
    }
  });

  it("describes en passant and captures", () => {
    const pos = positionAfter(START_FEN, ["e2e4", "a7a6", "e4e5", "d7d5"]);
    const m = describeMove(pos, "e5d6")!;
    expect(m.enPassant).toBe(true);
    expect(m.captured).toEqual({ square: "d5", piece: { role: "pawn", color: "black" } });
    expect(moveSteps(m)[0]).toBe("Togli pedone da d5");
  });

  it("describes promotion and check", () => {
    const pos = positionAfter("8/4P1k1/8/8/8/8/8/4K3 w - - 0 1", []);
    const m = describeMove(pos, "e7e8q")!;
    expect(m.promotion).toBe("queen");
    expect(moveText(m)).toBe("Pedone da e7 a e8, promuove a Donna");
  });

  it("detects mate", () => {
    const pos = positionAfter(START_FEN, ["f2f3", "e7e5", "g2g4"]);
    const m = describeMove(pos, "d8h4")!;
    expect(m.mate).toBe(true);
    expect(moveText(m)).toBe("Donna da d8 a h4, scacco matto");
  });

  it("rejects illegal moves", () => {
    expect(describeMove(positionAfter(START_FEN, []), "e2e5")).toBeNull();
  });
});

describe("parsePgn", () => {
  it("reads back the games saved in the archive", () => {
    const moves = ["e2e4", "c7c5", "g1f3", "d7d6", "f1b5", "c8d7", "e1g1"];
    const pgn = makePgn({ moves: uciToMovesText(START_FEN, moves), start: START_FEN }, { White: "Tu", Black: "Stockfish livello 2", Result: "0-1", Termination: "Abbandono" });
    expect(parsePgn(pgn)).toEqual({ startFen: START_FEN, moves });
  });

  it("gives null for text it can't read", () => {
    expect(parsePgn("1. e5 e4 *")).toBeNull();
  });
});
