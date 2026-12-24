// Two builds of a tiny "game" whose class and method names change the way the obfuscator renames
// them between game builds. `il-map` maps the Old build onto the New one; each class below holds
// one case (see the csproj for the VARIANT_OLD / VARIANT_NEW symbols):
//
//   aa -> ab   renamed class, renamed method with the same body           -> identical (aa::ab -> ab::ac)
//   ba         a constant changed in the called method; an uncalled clone   -> changed (ba::bb -> ba::bf); the clone,
//              in New repeats the Old body                                     whose body equals the Old one, is never a candidate
//   ca -> cg   same body, but it calls the changed method of ba            -> calleesChanged (ca::cb -> cg::ch)
//   da         New has two called methods with the Old body               -> ambiguous (da::db, no new name)
//   ea -> eb   the method is gone in New                                   -> missing (ea::ec)
//   fa -> fb   overloads: both fc go to one new name, the two fd do not    -> fa::fc identical (fb::fe), fa::fd ambiguous
//   ha         the static field's first value changed (in the .cctor)     -> ha::hb calleesChanged, ha::.cctor among them
//   ia         same fields, but the method reads the other float          -> ia::ib changed (fields told apart by place)
//   ja         New adds an obfuscated field, so fields have no place      -> ja::jb identical, flagged unplacedFields
//   Fx.Numbers.Big  a namespaced class quoted by its short name Big       -> Big::ka identical (Big::kb)
//   ma         New adds an int and swaps the floats, so they have no place; the methods that read
//              them vote                                                   -> ma::mb is ma::mj, ma::mc is ma::mi
//   pa         the two methods that read pb read different floats in New  -> pa::pb ambiguous, both votes listed
//   ra -> rb   New adds an overload beside the one method                 -> ambiguous (ra::rc: its new name rb::rd is
//              overloaded, and dump-il and the tables cannot name one overload)
//
// The Generic build is the Old one plus a generic class, which il-map refuses.
//
// Fields: aa::score keeps its name (ab::score), the obfuscated aa::ad becomes ab::ae, FxGame::bonus
// is gone in New. FxGame keeps its readable name and calls everything, so every real method has a
// caller. Types live in the global namespace, like the game's own classes.

public class FxGame
{
    public int turn;
#if !VARIANT_NEW
    public int bonus;
#endif

    public int Run(int x, string s)
    {
#if VARIANT_NEW
        var total = new ab().ac(x);
        total += ba.bf(x);
        total += cg.ch(x);
        total += da.dd(x) + da.de(x);
        total += fb.fe(x) + fb.fe(s) + fb.ff(x, x) + fb.fg(x);
        total += rb.rd(x) + rb.rd(s);
#else
        var total = new aa().ab(x);
        total += ba.bb(x);
        total += ca.cb(x);
        total += da.db(x);
        total += ea.ec(s);
        total += fa.fc(x) + fa.fc(s) + fa.fd(x, x) + fa.fd(x) + bonus;
        total += ra.rc(x);
#endif
        total += ha.hb(x) + (int)new ia().ib() + new ja().jb();
#if VARIANT_NEW
        total += Fx.Numbers.Big.kb(x);
        total += (int)(new ma().mk() + new ma().ml() + new ma().mm() + new pa().pj() + new pa().pk());
#else
        total += Fx.Numbers.Big.ka(x);
        total += (int)(new ma().me() + new ma().mf() + new ma().mg() + new pa().pe() + new pa().pf());
#endif
        return total + turn;
    }
}

#if VARIANT_NEW
public class ab
{
    public int score;
    private int ae = 1;

    public int ac(int x) => x * 3 + score + ae;
}
#else
public class aa
{
    public int score;
    private int ad = 1;

    public int ab(int x) => x * 3 + score + ad;
}
#endif

public class ba
{
    public float rate;

#if VARIANT_NEW
    // Never called; its body is the Old body of the called method.
    public static int bd(int x)
    {
        var y = x * 5;
        if (y > 100)
        {
            y = 100;
        }
        return y + 2;
    }

    public static int bf(int x)
    {
        var y = x * 5;
        if (y > 100)
        {
            y = 100;
        }
        return y + 7;
    }
#else
    public static int bb(int x)
    {
        var y = x * 5;
        if (y > 100)
        {
            y = 100;
        }
        return y + 2;
    }

    // Never called.
    public static int bc(int x)
    {
        var y = x * 5;
        if (y > 100)
        {
            y = 100;
        }
        return y + 9;
    }
#endif
}

#if VARIANT_NEW
public class cg
{
    public string label = "";

    public static int ch(int x) => ba.bf(x) * 2 + 3;
}
#else
public class ca
{
    public string label = "";

    public static int cb(int x) => ba.bb(x) * 2 + 3;
}
#endif

public class da
{
    public int armor;

#if VARIANT_NEW
    public static int dd(int x)
    {
        var y = x - 4;
        return y < 0 ? 0 : y;
    }

    public static int de(int x)
    {
        var y = x - 4;
        return y < 0 ? 0 : y;
    }
#else
    public static int db(int x)
    {
        var y = x - 4;
        return y < 0 ? 0 : y;
    }
#endif
}

#if VARIANT_NEW
public class eb
{
    public int lives;
    public string title = "";
}
#else
public class ea
{
    public int lives;
    public string title = "";

    public static int ec(string s) => s.Length * 2;
}
#endif

#if VARIANT_NEW
public class fb
{
    public int combo;

    public static int fe(int x) => x + 11;

    public static int fe(string s) => s.Length + 11;

    public static int ff(int x, int y) => x * y + 13;

    public static int fg(float x) => (int)x + 13;
}
#else
public class fa
{
    public int combo;

    public static int fc(int x) => x + 11;

    public static int fc(string s) => s.Length + 11;

    public static int fd(int x, int y) => x * y + 13;

    public static int fd(float x) => (int)x + 13;
}
#endif

public class ha
{
#if VARIANT_NEW
    public static int limit = 6;
#else
    public static int limit = 5;
#endif

    public static int hb(int x) => x + limit;
}

public class ia
{
#if VARIANT_NEW
    private float id = 1;
    private float ie = 2;

    public float ib() => ie;
#else
    private float ic = 1;
    private float id = 2;

    public float ib() => ic;
#endif
}

public class ja
{
    public int power;
    public int speed;
#if VARIANT_NEW
    private int jd;
    private float je;

    public int jb() => jd + power;

    public float jf() => je;
#else
    private int jc;

    public int jb() => jc + power;
#endif
}

#if VARIANT_GENERIC
public class gx<T>
{
    public T? value;
}
#endif

public class ma
{
    public int level;
    public int rank;
#if VARIANT_NEW
    private int mh;
    private float mi;
    private float mj;

    public float mk() => mj * 2;

    public float ml() => mj + mi;

    public float mm() => mi - 1;

    public int mn() => mh;
#else
    private float mb;
    private float mc;

    public float me() => mb * 2;

    public float mf() => mb + mc;

    public float mg() => mc - 1;
#endif
}

public class pa
{
    public int charge;
    public int drain;
#if VARIANT_NEW
    private int pg;
    private float ph;
    private float pi;

    public float pj() => ph * 3;

    public float pk() => pi + 4;

    public int pl() => pg;
#else
    private float pb;
    private float pc;

    public float pe() => pb * 3;

    public float pf() => pb + 4;

    public float pm() => pc;
#endif
}

namespace Fx.Numbers
{
    public struct Big
    {
#if VARIANT_NEW
        public static int kb(int x) => x * 7 + 1;
#else
        public static int ka(int x) => x * 7 + 1;
#endif
    }
}

#if VARIANT_NEW
public class rb
{
    public static int rd(int x) => x * 17 + 19;

    public static int rd(string s) => s.Length * 17 + 23;
}
#else
public class ra
{
    public static int rc(int x) => x * 17 + 19;
}
#endif
