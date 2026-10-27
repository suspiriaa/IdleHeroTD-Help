using GameIl.Interpreter;

namespace GameIl;

/// <summary>
/// A list of the game's world, as the neutral context gives it: either its exact elements (an
/// <c>"emptyList"</c>, or a probe's single-element list), or an all-false <c>List&lt;bool&gt;</c>
/// (<c>"falseList"</c>) whose entries are false except at probed indices. The length of an
/// all-false list is unknown, so only its entries by index can be read.
/// </summary>
public sealed class StubList
{
    private readonly IReadOnlyList<Value>? elements;
    private readonly IReadOnlySet<int> trueIndices;
    private readonly Action<int>? onIndexRead;

    private StubList(string origin, IReadOnlyList<Value>? elements, IReadOnlySet<int> trueIndices, Action<int>? onIndexRead)
    {
        Origin = origin;
        this.elements = elements;
        this.trueIndices = trueIndices;
        this.onIndexRead = onIndexRead;
    }

    /// <summary>Where the list came from, for error messages (e.g. "field 'map1Perks_equipped'").</summary>
    public string Origin { get; }

    public static StubList Exact(string origin, IReadOnlyList<Value> elements) =>
        new(origin, elements, new HashSet<int>(), null);

    /// <summary>An all-false list, true at <paramref name="trueIndices"/>; every index read is reported to <paramref name="onIndexRead"/>.</summary>
    public static StubList AllFalse(string origin, IReadOnlySet<int> trueIndices, Action<int>? onIndexRead) =>
        new(origin, null, trueIndices, onIndexRead);

    /// <summary>The exact elements; an all-false list has none to give.</summary>
    public IReadOnlyList<Value> Elements =>
        elements ?? throw new InterpreterException($"The length and elements of the {this} are unknown; only its entries by index are known (false).");

    public Value GetItem(int index)
    {
        if (elements is not null)
        {
            return index >= 0 && index < elements.Count
                ? elements[index]
                : throw new InterpreterException(
                    $"get_Item({index}) on the {this} (the game would throw ArgumentOutOfRangeException).");
        }
        if (index < 0)
        {
            throw new InterpreterException($"get_Item({index}) on the {this} (the game would throw ArgumentOutOfRangeException).");
        }
        onIndexRead?.Invoke(index);
        return Value.I4(trueIndices.Contains(index) ? 1 : 0);
    }

    public override string ToString() => elements is null
        ? $"all-false list for {Origin}{(trueIndices.Count == 0 ? "" : $" (true at {string.Join(", ", trueIndices.Order())})")}"
        : $"list for {Origin} with {elements.Count} element(s)";
}

/// <summary>The state of a foreach over a <see cref="StubList"/> (a <c>List&lt;T&gt;.Enumerator</c>).</summary>
public sealed class ListEnumerator
{
    private readonly IReadOnlyList<Value> elements;
    private int position = -1;

    public ListEnumerator(StubList list)
    {
        elements = list.Elements;
        Origin = list.Origin;
    }

    public string Origin { get; }

    public bool MoveNext()
    {
        if (position < elements.Count)
        {
            position++;
        }
        return position < elements.Count;
    }

    public Value Current =>
        position >= 0 && position < elements.Count
            ? elements[position]
            : throw new InterpreterException($"Current of the enumerator over {Origin} read outside the list.");

    public override string ToString() => $"enumerator over {Origin}";
}
