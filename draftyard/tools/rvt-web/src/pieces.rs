//! Reading a file a piece at a time, so that a large one need not be held in
//! memory whole. The browser can fetch any part of a file someone has chosen.

use std::io::{self, Read, Seek, SeekFrom};

const PIECE: u64 = 1 << 20;
const KEPT: usize = 8;

/// `len` bytes that `fetch(from, to)` gives any part of.
pub struct Pieces<F> {
    fetch: F,
    len: u64,
    at: u64,
    /// The pieces used last, the most recent at the end.
    kept: Vec<(u64, Vec<u8>)>,
}

impl<F: FnMut(u64, u64) -> io::Result<Vec<u8>>> Pieces<F> {
    pub fn new(len: u64, fetch: F) -> Self {
        Pieces { fetch, len, at: 0, kept: Vec::new() }
    }

    fn piece(&mut self, n: u64) -> io::Result<&[u8]> {
        if let Some(i) = self.kept.iter().position(|(k, _)| *k == n) {
            let p = self.kept.remove(i);
            self.kept.push(p);
        } else {
            let from = n * PIECE;
            let to = (from + PIECE).min(self.len);
            let bytes = (self.fetch)(from, to)?;
            if bytes.len() as u64 != to - from {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "the file ended early"));
            }
            if self.kept.len() == KEPT {
                self.kept.remove(0);
            }
            self.kept.push((n, bytes));
        }
        Ok(&self.kept[self.kept.len() - 1].1)
    }
}

impl<F: FnMut(u64, u64) -> io::Result<Vec<u8>>> Read for Pieces<F> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.at >= self.len || out.is_empty() {
            return Ok(0);
        }
        let o = (self.at % PIECE) as usize;
        let p = self.piece(self.at / PIECE)?;
        let n = out.len().min(p.len() - o);
        out[..n].copy_from_slice(&p[o..o + n]);
        self.at += n as u64;
        Ok(n)
    }
}

impl<F> Seek for Pieces<F> {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let at = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(d) => self.len.checked_add_signed(d),
            SeekFrom::Current(d) => self.at.checked_add_signed(d),
        };
        self.at = at.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "a place before the start"))?;
        Ok(self.at)
    }
}
