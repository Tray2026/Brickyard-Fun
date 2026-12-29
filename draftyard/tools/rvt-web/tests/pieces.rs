//! Reading in pieces gives the same bytes as reading from memory.

use rvt_web::pieces::Pieces;
use std::io::{Cursor, Read, Seek, SeekFrom};

fn both(len: usize) -> (Cursor<Vec<u8>>, Vec<u8>) {
    let all: Vec<u8> = (0..len).map(|i| (i * 7 + i / 251 + (i >> 16)) as u8).collect();
    (Cursor::new(all.clone()), all)
}

#[test]
fn the_same_bytes_wherever_they_are_read_from() {
    let (mut whole, all) = both((5 << 20) + 12_345);
    let mut asked = 0;
    let mut pieces = Pieces::new(all.len() as u64, |a, b| {
        asked += 1;
        Ok(all[a as usize..b as usize].to_vec())
    });
    let mut seed = 1u64;
    for _ in 0..4000 {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let (at, n) = ((seed >> 20) as usize % (all.len() + 50), (seed >> 50) as usize);
        let to = match seed % 3 {
            0 => SeekFrom::Start(at as u64),
            1 => SeekFrom::End(at as i64 - all.len() as i64),
            _ => SeekFrom::Current(at as i64 - whole.position() as i64),
        };
        assert_eq!(whole.seek(to).unwrap(), pieces.seek(to).unwrap());
        let (mut a, mut b) = (Vec::new(), Vec::new());
        (&mut whole).take(n as u64).read_to_end(&mut a).unwrap();
        (&mut pieces).take(n as u64).read_to_end(&mut b).unwrap();
        assert!(a == b, "{n} bytes from {at}");
    }
    drop(pieces);
    assert_eq!(asked, 6, "each piece is fetched once while there is room to keep it");
}

#[test]
fn a_file_that_ends_early_is_an_error() {
    let mut p = Pieces::new(3 << 20, |a, b| Ok(vec![0; ((b - a) as usize).min(1000)]));
    assert!(p.read(&mut [0; 10]).is_err());
    assert!(p.seek(SeekFrom::Current(-1)).is_err());
}
